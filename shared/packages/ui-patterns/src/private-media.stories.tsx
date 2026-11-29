import { useState } from "react"
import { sendPrivateMetaFile } from "../../channels/src/meta-private-files.js"

export default { title: "Canales/Archivo privado" }

/** El transporte simulado muestra las dos peticiones del adaptador; ningún archivo sale del navegador. */
export function SimulatedProvider() {
  const [steps, setSteps] = useState<string[]>([])
  return (
    <section>
      <h2>Enviar un archivo privado</h2>
      <button
        type="button"
        onClick={async () => {
          const seen: string[] = []
          await sendPrivateMetaFile(
            {
              channel: "whatsapp",
              host: "graph.facebook.com",
              account: "100",
              recipient: "200",
              token: "simulado",
            },
            new File(["Ejemplo"], "pedido.pdf", { type: "application/pdf" }),
            {
              fetch: async (_, init) => {
                const upload = init?.body instanceof FormData
                seen.push(
                  upload
                    ? "El proveedor recibió el archivo."
                    : "El mensaje usa el identificador del archivo.",
                )
                return Response.json(upload ? { id: "101" } : { messages: [{ id: "102" }] })
              },
            },
          )
          setSteps(seen)
        }}
      >
        Probar con proveedor simulado
      </button>
      <ol aria-live="polite">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </section>
  )
}
