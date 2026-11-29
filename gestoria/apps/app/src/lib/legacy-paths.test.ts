import { describe, expect, it } from "vitest"
import { currentPath } from "./legacy-paths"

describe("las direcciones de antes llevan a las de ahora", () => {
  it("Sofi sale de Configuración y conserva parámetros y ancla sin redirigir en bucle", () => {
    expect(currentPath("/s/abc/settings/sofi?view=learned#prueba")).toBe(
      "/s/abc/sofi?view=learned#prueba",
    )
    expect(currentPath("/s/abc/settings/sofi/")).toBe("/s/abc/sofi")
    expect(currentPath("/tiendas/abc/configuracion/sofi")).toBe("/s/abc/sofi")
    expect(currentPath("/tiendas/abc/sofi")).toBe("/s/abc/sofi")
    expect(currentPath("/s/abc/sofi")).toBeNull()
  })
  it("la tienda y cada pantalla, con lo que va tras ? y #", () => {
    expect(currentPath("/tiendas/abc")).toBe("/s/abc")
    expect(currentPath("/tiendas/abc/pedidos?pedido=p1")).toBe("/s/abc/orders?order=p1")
    expect(currentPath("/tiendas/abc/clientes/c9?q=ana")).toBe("/s/abc/customers/c9?q=ana")
    expect(currentPath("/tiendas/abc/catalogo/cargar")).toBe("/s/abc/catalog/import")
    expect(currentPath("/tiendas/abc/catalogo/p1#probar-como-clienta")).toBe(
      "/s/abc/catalog/p1#probar-como-clienta",
    )
    expect(currentPath("/tiendas/abc/configuracion/medios-de-pago?mp=prueba")).toBe(
      "/s/abc/settings/payment-methods?mp=test",
    )
    expect(currentPath("/tiendas/abc/configuracion/avisos")).toBe("/s/abc/settings/notifications")
    expect(currentPath("/tiendas/nueva")).toBe("/s/new")
  })
  it("lo que se mudó a Configuración, la cuenta, la invitación y la vuelta de Mercado Pago", () => {
    expect(currentPath("/tiendas/abc/equipo")).toBe("/s/abc/settings/team")
    expect(currentPath("/tiendas/abc/pagos-y-entregas")).toBe("/s/abc/settings/payment-methods")
    expect(currentPath("/s/abc/pagos-y-entregas")).toBe("/s/abc/settings/payment-methods")
    expect(currentPath("/cuenta/soporte?caso=1")).toBe("/account/support?case=1")
    expect(currentPath("/invitacion/datos")).toBe("/invitation/datos")
    expect(currentPath("/mercadopago/vuelta?code=x&state=y")).toBe(
      "/mercadopago/callback?code=x&state=y",
    )
  })
  it("las claves de antes tras ?, también en una dirección de ahora, con sus valores en inglés", () => {
    expect(currentPath("/s/abc/orders?pedido=p1&filtro=por_confirmar")).toBe(
      "/s/abc/orders?order=p1&filter=to_confirm",
    )
    expect(
      currentPath("/s/abc/customers?q=ana%20r&grupo=riesgo&medida=38&promociones=si&sort=-gasto"),
    ).toBe("/s/abc/customers?q=ana%20r&segment=at_risk&measure=38&promotions=yes&sort=-spent")
    expect(currentPath("/account?tienda=abc")).toBe("/account?store=abc")
    expect(currentPath("/login?next=%2Fs%2Fabc&bloqueada=1")).toBe(
      "/login?next=%2Fs%2Fabc&locked=1",
    )
    expect(currentPath("/forgot-password?vencido=1")).toBe("/forgot-password?expired=1")
    expect(currentPath("/s/abc/orders?filter=para_entregar")).toBe(
      "/s/abc/orders?filter=to_deliver",
    )
    expect(currentPath("/s/abc/settings/payment-methods?mp=prueba")).toBe(
      "/s/abc/settings/payment-methods?mp=test",
    )
    expect(currentPath("/s/abc/argos?vista=hara#x")).toBe("/s/abc/argos?view=planned#x")
    expect(currentPath("/tiendas/abc/clientes?desde=inicio")).toBe("/s/abc/customers?from=home")
  })
  it("una dirección de ahora no cambia", () => {
    expect(currentPath("/s/abc/orders?order=p1&filter=today")).toBeNull()
    expect(currentPath("/s/abc/catalog?product=nuevo-1")).toBeNull()
    expect(currentPath("/mercadopago/callback?code=x&state=y")).toBeNull()
    expect(currentPath("/s/abc#pedido=1")).toBeNull()
    expect(currentPath("/s/abc/orders")).toBeNull()
    expect(currentPath("/account")).toBeNull()
    expect(currentPath("/")).toBeNull()
    expect(currentPath("/mercadopago/callback")).toBeNull()
  })
})
