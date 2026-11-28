import { describe, expect, it } from "vitest"
import { currentPath } from "./rutas"

describe("las direcciones de antes llevan a las de ahora", () => {
  it("la tienda y cada pantalla, con lo que va tras ? y #", () => {
    expect(currentPath("/tiendas/abc")).toBe("/s/abc")
    expect(currentPath("/tiendas/abc/pedidos?pedido=p1")).toBe("/s/abc/orders?pedido=p1")
    expect(currentPath("/tiendas/abc/clientes/c9?q=ana")).toBe("/s/abc/customers/c9?q=ana")
    expect(currentPath("/tiendas/abc/catalogo/cargar")).toBe("/s/abc/catalog/import")
    expect(currentPath("/tiendas/abc/catalogo/p1#probar-como-clienta")).toBe(
      "/s/abc/catalog/p1#probar-como-clienta",
    )
    expect(currentPath("/tiendas/abc/configuracion/medios-de-pago?mp=prueba")).toBe(
      "/s/abc/settings/payment-methods?mp=prueba",
    )
    expect(currentPath("/tiendas/abc/configuracion/avisos")).toBe("/s/abc/settings/notifications")
    expect(currentPath("/tiendas/nueva")).toBe("/s/new")
  })
  it("lo que se mudó a Configuración, la cuenta, la invitación y la vuelta de Mercado Pago", () => {
    expect(currentPath("/tiendas/abc/equipo")).toBe("/s/abc/settings/team")
    expect(currentPath("/tiendas/abc/pagos-y-entregas")).toBe("/s/abc/settings/payment-methods")
    expect(currentPath("/cuenta/soporte?caso=1")).toBe("/account/support?caso=1")
    expect(currentPath("/invitacion/datos")).toBe("/invitation/datos")
    expect(currentPath("/mercadopago/vuelta?code=x&state=y")).toBe(
      "/mercadopago/callback?code=x&state=y",
    )
  })
  it("una dirección de ahora no cambia", () => {
    expect(currentPath("/s/abc/orders")).toBeNull()
    expect(currentPath("/account")).toBeNull()
    expect(currentPath("/")).toBeNull()
    expect(currentPath("/mercadopago/callback")).toBeNull()
  })
})
