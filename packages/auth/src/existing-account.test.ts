import { betterAuth } from "better-auth"
import { memoryAdapter } from "better-auth/adapters/memory"
import { describe, expect, it } from "vitest"
import { EXISTING_ACCOUNT_MESSAGE, existingAccountOnSignUp } from "./existing-account.js"

/** Better Auth con la verificación obligatoria de `createAuth`, sobre una base en memoria. */
function memoryAuth() {
  const db: Record<string, Record<string, unknown>[]> = { user: [], session: [], account: [], verification: [] }
  const sent: string[] = []
  const auth = betterAuth({
    secret: "secreto-de-prueba-0123456789abcdef",
    baseURL: "https://api.gestoria.test",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user }) => {
        sent.push(user.email)
      },
    },
    plugins: [existingAccountOnSignUp()],
  })
  const signUp = (email: string) =>
    auth.handler(
      new Request("https://api.gestoria.test/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Rosa Quispe", email, password: "una-clave-larga-123" }),
      }),
    )
  const status = async (email: string) => {
    const response = await auth.handler(
      new Request("https://api.gestoria.test/api/auth/email-status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      }),
    )
    return ((await response.json()) as { status?: string }).status
  }
  return { db, sent, signUp, status }
}

describe("crear una cuenta con un correo que ya tiene una", () => {
  it("una cuenta nueva recibe su correo de verificación", async () => {
    const { sent, signUp } = memoryAuth()
    expect((await signUp("rosa@tienda.test")).status).toBe(200)
    expect(sent).toEqual(["rosa@tienda.test"])
  })

  it("sin verificar, se le vuelve a enviar el enlace: «revisa tu correo» es verdad", async () => {
    const { db, sent, signUp } = memoryAuth()
    await signUp("rosa@tienda.test")
    const again = await signUp("Rosa@Tienda.test")
    expect(again.status).toBe(200)
    expect(sent).toEqual(["rosa@tienda.test", "rosa@tienda.test"])
    expect(db.user).toHaveLength(1)
  })

  it("ya verificada, lo dice para que entre con ella, y no envía nada", async () => {
    const { db, sent, signUp } = memoryAuth()
    await signUp("rosa@tienda.test")
    const user = db.user[0]
    if (user) user.emailVerified = true
    const again = await signUp("rosa@tienda.test")
    expect(again.status).toBe(422)
    expect(await again.json()).toMatchObject({
      code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
      message: EXISTING_ACCOUNT_MESSAGE,
    })
    expect(sent).toEqual(["rosa@tienda.test"])
  })
})

describe("al salir del campo del correo", () => {
  it("dice si está libre, con cuenta o con cuenta sin confirmar", async () => {
    const { db, status, signUp } = memoryAuth()
    expect(await status("nueva@tienda.test")).toBe("free")
    await signUp("rosa@tienda.test")
    expect(await status(" Rosa@Tienda.test ")).toBe("unverified")
    const user = db.user[0]
    if (user) user.emailVerified = true
    expect(await status("rosa@tienda.test")).toBe("taken")
  })
})
