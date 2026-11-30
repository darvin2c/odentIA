import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { COURIER_PACKAGE, deviceOf, emailLink, emailView, intentURL } from "./courier-email"

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImtAeC5wZSJ9.c2lnbmF0dXJh-_1"
const KEY = `${"Ab3".repeat(10)}Z9`
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; SM-A155M) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36"
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36"

describe("el enlace del correo de Reparto", () => {
  it("lee el de confirmar y el de la contraseña", () => {
    expect(emailLink(`#verify=${JWT}`)).toEqual({ kind: "verify", token: JWT })
    expect(emailLink(`#password=${KEY}`)).toEqual({ kind: "password", token: KEY })
  })

  it.each([
    "",
    "#",
    "#verify=",
    "#password=",
    `#${JWT}`,
    `#token=${KEY}`,
    `#verify=${KEY}`,
    `#password=${JWT}`,
    `#password=${KEY.slice(1)}`,
    `#verify=${JWT.slice(0, JWT.lastIndexOf("."))}`,
    `#verify=${JWT}&utm=1`,
    `#password=${KEY};end`,
    `#verify=${"a".repeat(3000)}.b.c`,
  ])("sin la forma de un enlace, nada: %s", (hash) => {
    expect(emailLink(hash)).toBeNull()
    expect(emailView(hash, ANDROID)).toEqual({ view: "invalid" })
  })

  it("reconoce el aparato; un iPad que se presenta como Mac también es de Apple", () => {
    expect(deviceOf(ANDROID, 5)).toBe("android")
    expect(deviceOf(IPHONE, 5)).toBe("ios")
    expect(deviceOf(MAC, 5)).toBe("ios")
    expect(deviceOf(MAC, 0)).toBe("computer")
    expect(deviceOf(WINDOWS, 10)).toBe("computer")
  })

  it("en un Android ofrece abrir la app y, sin ella, la descarga sin el token", () => {
    expect(intentURL({ kind: "password", token: KEY })).toBe(
      `intent://gestoria24.com/courier/email?password=${KEY}#Intent;scheme=https;package=com.gestoria24.reparto;S.browser_fallback_url=https%3A%2F%2Fgestoria24.com%2Fandroid;end`,
    )
    const view = emailView(`#verify=${JWT}`, ANDROID, 5)
    expect(view).toEqual({ view: "android", open: intentURL({ kind: "verify", token: JWT }) })
    expect(view.view === "android" && view.open.split("S.browser_fallback_url=")[1]).not.toContain(
      JWT,
    )
  })

  it("en un iPhone o una computadora no ofrece abrir nada", () => {
    expect(emailView(`#verify=${JWT}`, IPHONE, 5)).toEqual({ view: "ios" })
    expect(emailView(`#verify=${JWT}`, WINDOWS)).toEqual({ view: "computer" })
  })

  it("Android reconoce el dominio como de la app (assetlinks.json)", () => {
    const links = JSON.parse(
      readFileSync(new URL("../../public/.well-known/assetlinks.json", import.meta.url), "utf8"),
    )
    expect(links).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: COURIER_PACKAGE,
          sha256_cert_fingerprints: [
            "82:E2:D9:CF:60:F3:D9:95:8C:18:2A:71:D3:8A:22:48:AC:9E:D9:F7:B2:43:DB:22:2D:CD:06:26:A5:15:A9:FB",
          ],
        },
      },
    ])
  })
})
