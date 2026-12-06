import { Button, cn, FieldGroup, Tabs, TabsContent, TabsList, TabsTrigger, toast } from "@shared/ui"
import { ConfirmDialog, FormDrawer, useAppForm, useFormSurface } from "@shared/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { TriangleAlert } from "lucide-react"
import { Fragment, useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { api } from "./lib/api"
import { LINK_DOMAIN } from "./lib/brand"
import type { PolicyPageBlock, PolicyScreen } from "./lib/return-policy"
import { useStoreContext } from "./stores"

type PageKey = "returns" | "warranty"

const PAGE_NAME: Record<PageKey, string> = {
  returns: "Cambios y devoluciones",
  warranty: "Garantía",
}

/** Lo mismo que acepta el servidor: hasta 16 bloques por página, de hasta 700 letras cada uno. */
const MAX_BLOCKS = 16
const MAX_CHARS = 700

/** Mientras la IA escribe el texto se vuelve a pedir la pantalla cada 4 s, hasta ~1 minuto. */
const POLL_MS = 4000
const POLL_TIMES = 15

/** El texto que ve Rosa para editar: un título es «## título», los párrafos van separados por una línea en blanco. */
function blocksToText(blocks: PolicyPageBlock[]): string {
  return blocks.map((b) => (b.kind === "h" ? `## ${b.text}` : b.text)).join("\n\n")
}

/** Lo inverso: cada línea «## …» es un título; el resto, párrafos separados por una línea en blanco. */
function textToBlocks(text: string): PolicyPageBlock[] {
  const blocks: PolicyPageBlock[] = []
  for (const chunk of text.split(/\n\s*\n/)) {
    let paragraph: string[] = []
    const flush = () => {
      const joined = paragraph.join("\n").trim()
      if (joined) blocks.push({ kind: "p", text: joined })
      paragraph = []
    }
    for (const line of chunk.split("\n")) {
      if (/^\s*##\s+/.test(line)) {
        flush()
        const title = line.replace(/^\s*##\s+/, "").trim()
        if (title) blocks.push({ kind: "h", text: title })
      } else paragraph.push(line)
    }
    flush()
  }
  return blocks
}

/** Una página dentro del límite del servidor, con el mensaje que la persona entiende. */
function pageProblem(text: string, name: string): string | null {
  const blocks = textToBlocks(text)
  if (blocks.length > MAX_BLOCKS)
    return `«${name}» tiene ${blocks.length} partes y el máximo es ${MAX_BLOCKS}. Junta algunas o quita las que sobren.`
  const long = blocks.findIndex((b) => b.text.length > MAX_CHARS)
  if (long >= 0)
    return `Una parte de «${name}» tiene más de ${MAX_CHARS} letras. Sepárala con una línea en blanco.`
  return null
}

/** `**así**` va en negrita; se parte el texto y nunca se pinta HTML. */
function Bold({ text }: { text: string }) {
  return (
    <>
      {text.split("**").map((part, i) =>
        i % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: el texto no cambia de orden
          <b key={i}>{part}</b>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: el texto no cambia de orden
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  )
}

function Blocks({ blocks }: { blocks: PolicyPageBlock[] }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      {blocks.map((block, i) =>
        block.kind === "h" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de orden
          <h4 key={i} className="mt-1 font-semibold first:mt-0">
            <Bold text={block.text} />
          </h4>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de orden
          <p key={i} className="whitespace-pre-line">
            <Bold text={block.text} />
          </p>
        ),
      )}
    </div>
  )
}

/**
 * «Así lo lee tu clienta»: las dos páginas largas de la tienda en línea («Cambios y devoluciones» y
 * «Garantía»), escritas por la IA con la política. Arriba de cada una va el resumen exacto; aquí se ve,
 * se corrige o se pide de nuevo el texto de abajo. Lo que la tienda no dice, la IA no lo promete.
 */
export function PolicyPagesSection({
  storeId,
  screen,
  onEditNote,
}: {
  storeId: string
  screen: PolicyScreen
  onEditNote: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const headingId = useId()
  const [tab, setTab] = useState<PageKey>("returns")
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [writeError, setWriteError] = useState<string | null>(null)
  const editButton = useRef<HTMLButtonElement | null>(null)
  const { pages } = screen
  const text = pages.text

  const putScreen = (next: PolicyScreen) =>
    queryClient.setQueryData(["politica-de-cambios", storeId], next)

  // La IA lo está escribiendo: se vuelve a pedir la pantalla un rato, hasta que llegue.
  const waiting = !pages.current && pages.ai && text?.by !== "person" && !pages.failed
  useEffect(() => {
    if (!waiting) return
    let times = 0
    const timer = setInterval(() => {
      times += 1
      void queryClient.invalidateQueries({ queryKey: ["politica-de-cambios", storeId] })
      if (times >= POLL_TIMES) clearInterval(timer)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, queryClient, storeId])

  const write = useMutation({
    mutationFn: () =>
      api<PolicyScreen>(`/api/stores/${storeId}/return-policy/pages/write`, { method: "POST" }),
    onSuccess: (next) => {
      setWriteError(null)
      putScreen(next)
      toast.success("Listo. Tu tienda ya muestra el texto nuevo.")
    },
    onError: (error) => {
      setWriteError(error.message)
      toast.error(error.message)
    },
  })

  const askAgain = () => {
    setWriteError(null)
    if (text?.by === "person") setConfirming(true)
    else write.mutate()
  }

  const staleByPerson = !!text && !pages.current && text.by === "person"
  const updating = !!text && !pages.current && text.by === "ai" && !pages.failed
  // La IA no pudo escribir el de la política de hoy: la tienda muestra solo el resumen.
  const failed = !pages.current && pages.ai && text?.by !== "person" && pages.failed
  const shopUrl =
    store.link && screen.adopted
      ? `https://${store.link}${LINK_DOMAIN}/${tab === "returns" ? "returns" : "warranty"}`
      : null
  const canEdit = screen.saved

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id={headingId} className="text-base font-semibold">
          Así lo lee tu clienta
        </h2>
        <p className="text-sm text-muted-foreground">
          La IA lo escribe con lo que elegiste arriba y lo publica en tu tienda en línea.
        </p>
      </div>

      {pages.missing.length > 0 ? (
        <div
          role="note"
          className="flex flex-col gap-2 rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm"
        >
          <p className="font-medium">Tu clienta va a preguntar esto, y tu política no lo dice:</p>
          <ul className="list-disc pl-5">
            {pages.missing.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>
            Escríbelo en tu{" "}
            <Button
              type="button"
              variant="link"
              className="h-auto min-h-11 px-0 align-baseline md:min-h-0"
              onClick={onEditNote}
            >
              Nota para tu clienta
            </Button>{" "}
            y la IA lo suma. Lo que no le digas, no lo promete.
          </p>
        </div>
      ) : null}

      <div className="elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
        <Tabs value={tab} onValueChange={(value) => setTab(value as PageKey)}>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <TabsList className="h-12! w-full sm:w-fit">
              {(["returns", "warranty"] as const).map((key) => (
                <TabsTrigger key={key} value={key} className="min-h-11 flex-1 sm:flex-none">
                  {PAGE_NAME[key]}
                </TabsTrigger>
              ))}
            </TabsList>
            {shopUrl ? (
              <a
                href={shopUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center text-sm underline md:min-h-0"
              >
                Ver en tu tienda ↗<span className="sr-only"> (se abre en otra pestaña)</span>
              </a>
            ) : null}
          </div>

          {(["returns", "warranty"] as const).map((key) => (
            <TabsContent key={key} value={key} className="flex min-w-0 flex-col gap-3 pt-3">
              {text ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    {failed
                      ? "Este texto es de tu política anterior: tu tienda muestra solo el resumen."
                      : updating
                        ? "Actualizando…"
                        : text.by === "ai"
                          ? "✦ Lo escribió la IA con tu política · se actualiza solo cuando la cambias"
                          : "Lo corregiste tú"}
                  </p>
                  <Blocks blocks={text[key]} />
                </>
              ) : pages.ai && !failed ? (
                <p role="status" className="text-sm text-muted-foreground">
                  La IA lo está escribiendo…
                </p>
              ) : failed ? null : (
                <p className="text-sm text-muted-foreground">
                  Cuando la IA esté disponible, la escribirá. Mientras tanto, tu tienda muestra el
                  resumen.
                </p>
              )}
            </TabsContent>
          ))}
        </Tabs>

        {staleByPerson ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            Cambiaste tu política después de corregir este texto. Hasta que lo revises y lo guardes,
            tu tienda muestra solo el resumen.
          </p>
        ) : null}

        {failed ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            La IA no pudo escribirlo ahora. Lo intenta sola en unos minutos, o toca «Escribir de
            nuevo».
          </p>
        ) : null}

        {writeError ? (
          <p role="alert" className="text-sm text-destructive">
            {writeError}
          </p>
        ) : null}

        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button
              ref={editButton}
              type="button"
              variant="outline"
              className="min-h-11 md:min-h-9"
              disabled={!text}
              onClick={() => setEditing(true)}
            >
              Editar el texto
            </Button>
            <Button
              type="button"
              variant={staleByPerson ? "default" : "outline"}
              className={cn("min-h-11 md:min-h-9", staleByPerson && "ring-2 ring-warning/60")}
              disabled={write.isPending || !pages.ai}
              aria-busy={write.isPending}
              onClick={askAgain}
            >
              {write.isPending ? "Escribiendo… puede tardar un momento" : "Escribir de nuevo"}
            </Button>
          </div>
        ) : null}
      </div>

      {editing && text ? (
        <EditPagesDrawer
          storeId={storeId}
          text={text}
          onSaved={putScreen}
          onClose={() => {
            setEditing(false)
            requestAnimationFrame(() => editButton.current?.focus())
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirming}
        variant="default"
        title="¿Escribir de nuevo?"
        description="Se reemplaza tu texto por uno nuevo de la IA."
        confirmLabel="Escribir de nuevo"
        cancelLabel="Cancelar"
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          write.mutate()
        }}
      />
    </section>
  )
}

const pagesSchema = z
  .object({ returns: z.string(), warranty: z.string() })
  .superRefine((v, ctx) => {
    for (const key of ["returns", "warranty"] as const) {
      const problem = pageProblem(v[key], PAGE_NAME[key])
      if (problem) ctx.addIssue({ code: "custom", path: [key], message: problem })
    }
  })

function EditPagesDrawer({
  storeId,
  text,
  onSaved,
  onClose,
}: {
  storeId: string
  text: { returns: PolicyPageBlock[]; warranty: PolicyPageBlock[] }
  onSaved: (screen: PolicyScreen) => void
  onClose: () => void
}) {
  const form = useAppForm({
    defaultValues: { returns: blocksToText(text.returns), warranty: blocksToText(text.warranty) },
    validators: { onSubmit: pagesSchema },
    onSubmit: async ({ value }) => {
      const next = await api<PolicyScreen>(`/api/stores/${storeId}/return-policy/pages`, {
        method: "PUT",
        body: { returns: textToBlocks(value.returns), warranty: textToBlocks(value.warranty) },
      })
      onSaved(next)
      toast.success("Guardado. Tu tienda ya muestra tu texto.")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Editar el texto"
      description="Una línea que empieza con ## es un título. Separa los párrafos con una línea en blanco y pon **entre asteriscos** lo que quieras en negrita."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <FieldGroup className="gap-5">
        {(["returns", "warranty"] as const).map((key) => (
          <form.AppField key={key} name={key}>
            {(field) => (
              <field.TextareaField
                label={PAGE_NAME[key]}
                rows={12}
                textareaClassName="min-h-48 font-mono text-sm"
              />
            )}
          </form.AppField>
        ))}
      </FieldGroup>
    </FormDrawer>
  )
}
