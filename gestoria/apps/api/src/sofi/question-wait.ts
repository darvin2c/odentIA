import { conversation, type Db, product, productQuestion } from "@gestoria/db"
import { and, asc, eq, isNull, lte, ne } from "drizzle-orm"
import { answer, type SofiDeps } from "./sofi.js"

/*
 * Si nadie le responde a Sofi (lienzo «La ficha del producto y la vitrina», tablero 08; decisión 4):
 * pasadas 2 horas desde que la clienta preguntó algo que la ficha no dice, Sofi le escribe una
 * vez que aún no le confirman ese dato y que le avisa apenas lo tenga. Nunca inventa la respuesta
 * ni deja a la clienta sin saber. El aviso sigue arriba en la Bandeja y en «Te toca».
 *
 * Solo en una conversación que atiende Sofi: si la atiende una persona, Sofi no escribe (`answer`
 * lo decide). Cada pregunta se avisa una sola vez (`wait_told_at`), aunque Sofi no pudiera
 * escribir: así nunca se repite.
 */

export const WAIT_BEFORE_TELLING_MS = 2 * 60 * 60 * 1000

export async function runQuestionWait(ownerDb: Db, sofi: SofiDeps, now = new Date()) {
  const due = await ownerDb
    .select({
      id: productQuestion.id,
      storeId: productQuestion.storeId,
      conversationId: productQuestion.conversationId,
      product: product.name,
    })
    .from(productQuestion)
    .innerJoin(
      product,
      and(eq(product.id, productQuestion.productId), eq(product.storeId, productQuestion.storeId)),
    )
    // Solo chats de verdad: las de «Probar a Sofi» no esperan a nadie.
    .innerJoin(
      conversation,
      and(
        eq(conversation.id, productQuestion.conversationId),
        eq(conversation.storeId, productQuestion.storeId),
      ),
    )
    .where(
      and(
        isNull(productQuestion.answer),
        isNull(productQuestion.waitToldAt),
        ne(conversation.channel, "test"),
        lte(productQuestion.askedAt, new Date(now.getTime() - WAIT_BEFORE_TELLING_MS)),
      ),
    )
    .orderBy(asc(productQuestion.askedAt))
    .limit(50)
  let told = 0
  // Una conversación con varias preguntas esperando recibe un solo aviso.
  const done = new Set<string>()
  for (const row of due) {
    // Primero se marca: si el envío falla, no se reintenta como si fuera seguro repetirlo.
    await ownerDb
      .update(productQuestion)
      .set({ waitToldAt: now })
      .where(and(eq(productQuestion.id, row.id), isNull(productQuestion.waitToldAt)))
    if (!row.conversationId || done.has(row.conversationId)) continue
    done.add(row.conversationId)
    try {
      const result = await answer(sofi, row.storeId, row.conversationId, {
        text: `Pasaron dos horas y la tienda todavía no responde lo que preguntó la clienta de «${row.product}». Dile solo que aún no te confirman ese dato y que apenas lo tengas le avisas por aquí. No respondas la pregunta ni supongas nada.`,
      })
      if (result.status === "replied") told += 1
    } catch (error) {
      console.error("gestoria-api: Sofi no pudo avisar que sigue esperando el dato", error)
    }
  }
  return { due: due.length, told }
}
