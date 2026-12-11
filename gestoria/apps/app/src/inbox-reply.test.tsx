// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

import { ReplyForm, TemplatesDrawer } from "./inbox-reply"

const apiMock = vi.hoisted(() => vi.fn())
vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: apiMock,
}))

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
  // jsdom no arma vistas previas de archivos.
  if (!URL.createObjectURL) URL.createObjectURL = () => "blob:prueba"
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {}
})
afterEach(cleanup)

type Draft = { text: string; id: string; template?: { name: string; language: string } }

const chat = (id: string, channel: "messenger" | "whatsapp" = "messenger") =>
  ({ id, channel, name: "Elena" }) as never

/** La Bandeja: guarda el borrador de cada chat y deja cambiar de chat. */
function Harness({
  send,
  needsTemplate = false,
}: {
  send: (input: Draft & { chatId: string }) => Promise<unknown>
  needsTemplate?: boolean
}) {
  const [selected, select] = useState("a")
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  return (
    <>
      <button type="button" onClick={() => select("a")}>
        Chat A
      </button>
      <button type="button" onClick={() => select("b")}>
        Chat B
      </button>
      <ReplyForm
        key={selected}
        chat={chat(selected)}
        draft={drafts[selected]}
        needsTemplate={needsTemplate}
        onDraft={(draft) => setDrafts((old) => ({ ...old, [selected]: draft }))}
        send={async (input) => {
          const result = await send(input)
          setDrafts((old) => {
            if (old[input.chatId]?.id !== input.id) return old
            const { [input.chatId]: _gone, ...rest } = old
            return rest
          })
          return result
        }}
        busy={false}
      />
    </>
  )
}

describe("responder a la clienta", () => {
  it("el borrador de cada chat sobrevive al cambiar de chat", async () => {
    render(<Harness send={async () => {}} />)
    await userEvent.type(screen.getByRole("textbox", { name: "Respuesta" }), "Hola Elena")
    await userEvent.click(screen.getByRole("button", { name: "Chat B" }))
    expect(screen.getByRole("textbox", { name: "Respuesta" })).toHaveProperty("value", "")
    await userEvent.click(screen.getByRole("button", { name: "Chat A" }))
    expect(screen.getByRole("textbox", { name: "Respuesta" })).toHaveProperty("value", "Hola Elena")
  })

  it("sin texto lo dice en su campo y no envía", async () => {
    const send = vi.fn(async () => {})
    render(<Harness send={send} />)
    await userEvent.click(screen.getByRole("button", { name: "Responder por Messenger" }))
    expect(await screen.findByText("Escribe la respuesta.")).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it("fuera de las 24 horas lo dice en su campo y no envía", async () => {
    const send = vi.fn(async () => {})
    render(<Harness send={send} needsTemplate />)
    await userEvent.type(screen.getByRole("textbox", { name: "Respuesta" }), "Hola")
    await userEvent.click(screen.getByRole("button", { name: "Responder por Messenger" }))
    expect(await screen.findByText(/Pasaron 24 horas/)).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it("si falla, el borrador queda y el reintento usa el mismo id (no sale dos veces)", async () => {
    const ids: string[] = []
    const send = vi.fn(async (input: Draft & { chatId: string }) => {
      ids.push(input.id)
      if (ids.length === 1) throw new Error("No salió")
    })
    render(<Harness send={send} />)
    await userEvent.type(screen.getByRole("textbox", { name: "Respuesta" }), "Hola")
    await userEvent.click(screen.getByRole("button", { name: "Responder por Messenger" }))
    expect(await screen.findByText("No salió")).toBeTruthy()
    expect(screen.getByRole("textbox", { name: "Respuesta" })).toHaveProperty("value", "Hola")
    await userEvent.click(screen.getByRole("button", { name: "Responder por Messenger" }))
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Respuesta" })).toHaveProperty("value", ""),
    )
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })
})

/** La Bandeja con un archivo elegido: se sube aparte y, al salir, se quita (como `inbox.tsx`). */
function WithFile({
  send,
  upload,
}: {
  send: (input: Draft & { chatId: string }) => Promise<unknown>
  upload: (id: string) => Promise<unknown>
}) {
  const [draft, setDraft] = useState<Draft | undefined>()
  const [file, setFile] = useState<{ id: string; file: File } | undefined>({
    id: "archivo-1",
    file: new File(["foto"], "suela.jpg", { type: "image/jpeg" }),
  })
  return (
    <ReplyForm
      chat={chat("a")}
      draft={draft}
      needsTemplate={false}
      onDraft={setDraft}
      send={async (input) => {
        await send(input)
        setDraft(undefined)
      }}
      busy={false}
      file={file}
      onPickFile={() => {}}
      onRemoveFile={() => setFile(undefined)}
      uploadFile={async () => {
        if (!file) return
        await upload(file.id)
        setFile(undefined)
      }}
    />
  )
}

describe("la caja de respuesta", () => {
  it("Enter envía y Mayús+Enter baja de línea", async () => {
    const send = vi.fn(async (_input: Draft & { chatId: string }) => {})
    render(<Harness send={send} />)
    const box = screen.getByRole("textbox", { name: "Respuesta" })
    await userEvent.type(box, "Hola{Shift>}{Enter}{/Shift}Elena")
    expect(send).not.toHaveBeenCalled()
    await userEvent.type(box, "{Enter}")
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[0].text).toBe("Hola\nElena")
  })

  it("con archivo y texto sale primero el archivo, y el reintento no lo repite", async () => {
    const order: string[] = []
    let fail = true
    const upload = vi.fn(async (id: string) => {
      order.push(`archivo ${id}`)
    })
    const send = vi.fn(async (input: Draft & { chatId: string }) => {
      order.push(`texto ${input.text}`)
      if (fail) {
        fail = false
        throw new Error("No salió")
      }
    })
    render(<WithFile send={send} upload={upload} />)
    expect(screen.getByText("suela.jpg")).toBeTruthy()
    await userEvent.type(screen.getByRole("textbox", { name: "Respuesta" }), "Mira la suela")
    await userEvent.click(screen.getByRole("button", { name: "Responder por Messenger" }))
    expect(await screen.findByText("No salió")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Responder por Messenger" }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(upload).toHaveBeenCalledTimes(1)
    expect(order).toEqual(["archivo archivo-1", "texto Mira la suela", "texto Mira la suela"])
  })

  it("un archivo solo, sin texto, también sale", async () => {
    const upload = vi.fn(async () => {})
    const send = vi.fn(async () => {})
    render(<WithFile send={send} upload={upload} />)
    await userEvent.click(screen.getByRole("button", { name: "Responder por Messenger" }))
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
    expect(send).not.toHaveBeenCalled()
    expect(screen.queryByText("Escribe la respuesta.")).toBeNull()
  })
})

describe("mensajes aprobados", () => {
  const payment = {
    name: "gestoria_recordar_pago",
    language: "es",
    title: "Recordar pago",
    body: "Hola, {{1}}. Tu pedido {{2}} en {{3}} está esperando tu pago de {{4}}.",
    variables: 4,
    fields: [
      { key: "name", label: "Nombre de la clienta" },
      { key: "order", label: "Número de pedido" },
      { key: "store", label: "Tu tienda" },
      { key: "amount", label: "Monto" },
    ],
    values: { name: "Carla", order: "CR-0143", store: "Tienda Sol", amount: "" },
  }

  it("llena los datos con su nombre, la vista previa no deja {{n}} y falta el monto", async () => {
    apiMock.mockResolvedValue([payment])
    const choose = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TemplatesDrawer path="/t" open onClose={() => {}} choose={choose} />
      </QueryClientProvider>,
    )
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText("Mensaje"), "gestoria_recordar_pago/es")
    expect(screen.getByRole("option", { name: "Recordar pago" })).toBeTruthy()
    expect((screen.getByLabelText("Nombre de la clienta") as HTMLInputElement).value).toBe("Carla")
    expect(document.body.textContent).not.toMatch(/\{\{\d\}\}/)
    expect(document.querySelector("mark")?.textContent).toBe("[Monto]")
    const send = screen.getByRole("button", { name: "Usar en la respuesta" }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(screen.getByText(/Falta: monto/)).toBeTruthy()
    await user.type(screen.getByLabelText("Monto"), "S/ 50.00")
    expect(send.disabled).toBe(false)
    await user.click(send)
    expect(choose).toHaveBeenCalledWith(
      "Hola, Carla. Tu pedido CR-0143 en Tienda Sol está esperando tu pago de S/ 50.00.",
      "gestoria_recordar_pago",
      "es",
    )
  })
})
