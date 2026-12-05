import { generateKeyPair, SignJWT } from "jose"
import { describe, expect, it } from "vitest"
import { acceptedIssuers, readAccountToken } from "./account.js"

describe("el emisor del token de la cuenta (ADR 0257)", () => {
  it("acepta el de la cuenta y el de antes, del mismo dominio y nada más", () => {
    expect(acceptedIssuers("https://account.gestoria24.com")).toEqual([
      "https://account.gestoria24.com",
      "https://api.gestoria24.com",
    ])
    expect(acceptedIssuers("https://api.gestoria24.com/")).toEqual([
      "https://api.gestoria24.com",
      "https://account.gestoria24.com",
    ])
    // Una dirección que no es ninguna de las dos queda sola.
    expect(acceptedIssuers("http://localhost:3001")).toEqual(["http://localhost:3001"])
  })

  it("el token firmado por la cuenta vale con cualquiera de los dos emisores", async () => {
    const { publicKey, privateKey } = await generateKeyPair("EdDSA")
    const config = { url: "https://account.gestoria24.com", eventsSecret: "" }
    const keys = (async () => publicKey) as never
    const sign = (issuer: string) =>
      new SignJWT({ email: "rosa@calzados.test", emailVerified: true, name: "Rosa" })
        .setProtectedHeader({ alg: "EdDSA" })
        .setSubject("u-rosa")
        .setIssuer(issuer)
        .setAudience("gestoria")
        .setIssuedAt()
        .setExpirationTime("15m")
        .sign(privateKey)
    for (const issuer of ["https://account.gestoria24.com", "https://api.gestoria24.com"])
      expect((await readAccountToken(await sign(issuer), config, keys)).sub, issuer).toBe("u-rosa")
    for (const issuer of ["https://account.otro.com", "https://admin.gestoria24.com", "https://gestoria24.com"])
      await expect(readAccountToken(await sign(issuer), config, keys), issuer).rejects.toThrow()
  })
})
