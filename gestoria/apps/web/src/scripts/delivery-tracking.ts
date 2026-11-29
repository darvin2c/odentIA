// El seguimiento de una entrega para la clienta (ADR 0249), como pieza: arma lo suyo dentro del
// elemento que recibe, así el link del pedido puede sumarlo sin duplicarlo (con sus estilos,
// `styles/delivery-tracking.css`). Lleva el logo y el color de la tienda, el primer nombre de quien
// reparte y si está cerca. Sin mapa: el punto nunca llega al navegador.
import { brandPalette, normalizeBrandColor } from "@odentia/ui/lib/brand-color"
import { readTracking, type Tracking } from "../lib/courier"

export interface DeliveryTrackingOptions {
  apiURL: string
  /** La clave de la salida (`trackingKey`); null si el enlace no la trae. */
  key: string | null
  /** El nivel del título: `h1` si el seguimiento es la página, `h2` dentro de otra. */
  heading?: "h1" | "h2"
  everyMs?: number
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, name: string) {
  const node = document.createElement(tag)
  node.className = name
  return node
}

/** Escribe solo lo que cambió: un lector de pantalla no repite lo mismo cada vuelta. */
function write(node: HTMLElement, text: string) {
  if (node.textContent !== text) node.textContent = text
  node.hidden = !text
}

/** Dibuja el seguimiento y lo mantiene al día; devuelve cómo quitarlo. */
export function mountDeliveryTracking(root: HTMLElement, options: DeliveryTrackingOptions) {
  const box = element("div", "seguimiento")
  const shop = element("div", "seguimiento__tienda")
  const logo = element("img", "seguimiento__logo")
  const shopName = element("p", "seguimiento__nombre")
  const title = element(options.heading ?? "h2", "seguimiento__titulo")
  const news = element("div", "seguimiento__noticia")
  const status = element("p", "seguimiento__estado")
  const near = element("p", "seguimiento__cerca")
  const problem = element("p", "seguimiento__problema")
  const retry = element("button", "seguimiento__reintentar")
  logo.alt = ""
  logo.hidden = true
  shop.hidden = true
  shop.append(logo, shopName)
  title.textContent = "Tu entrega"
  news.setAttribute("aria-live", "polite")
  news.tabIndex = -1
  write(status, "Consultando tu pedido…")
  write(near, "")
  write(problem, "")
  retry.type = "button"
  retry.textContent = "Volver a intentar"
  retry.hidden = true
  news.append(status, near, problem)
  box.append(shop, title, news, retry)
  root.replaceChildren(box)

  let timer = 0
  let busy = false
  let gone = false
  let known = false
  let logoPath = ""
  // Un logo que no abre no deja un hueco roto: queda el nombre, y la vuelta siguiente lo reintenta.
  logo.addEventListener("error", () => {
    logo.hidden = true
    logoPath = ""
  })

  function brand(store: Extract<Tracking, { state: "on_the_way" }>["store"]) {
    shop.hidden = false
    write(shopName, store.name)
    // El enlace firmado cambia en cada consulta; la imagen solo cuando cambia el archivo.
    const path = store.logo?.split("?")[0] ?? ""
    if (path !== logoPath) {
      logoPath = path
      logo.hidden = !store.logo
      if (store.logo) logo.src = store.logo
      else logo.removeAttribute("src")
    }
    const color = store.color ? normalizeBrandColor(store.color) : null
    if (!color) return box.removeAttribute("style")
    // Los tonos legibles salen de la cuenta común del color (ADR 0162).
    const tones = brandPalette(color).light
    box.style.setProperty("--marca", tones.primary)
    box.style.setProperty("--marca-suave", tones.soft)
    box.style.setProperty("--marca-suave-letra", tones.softForeground)
    box.style.setProperty("--marca-relleno", tones.fill)
    box.style.setProperty("--marca-letra", tones.fillForeground)
  }

  function show(tracking: Tracking) {
    const hadFocus = document.activeElement === retry
    retry.hidden = tracking.state !== "error"
    if (tracking.state === "error") {
      // Lo último que se supo queda, dicho como viejo; «está cerca» ya no se afirma.
      write(near, "")
      if (!known) write(status, "")
      write(
        problem,
        known
          ? "No pudimos actualizar. Lo de arriba es lo último que supimos."
          : "No pudimos consultar tu entrega. Revisa tu señal.",
      )
      return
    }
    write(problem, "")
    if (tracking.state === "ended") {
      known = false
      write(status, "Este enlace ya no tiene una entrega en camino.")
      write(near, "")
    } else {
      known = true
      brand(tracking.store)
      write(status, `En camino con ${tracking.name}`)
      write(near, tracking.near ? `${tracking.name} está cerca` : "")
    }
    if (hadFocus) news.focus()
  }

  async function refresh() {
    window.clearTimeout(timer)
    if (busy || gone) return
    busy = true
    const tracking = await readTracking(options.apiURL, options.key)
    busy = false
    if (gone) return
    show(tracking)
    // Con la página escondida no se consulta: al volver, se pone al día.
    if (options.key && !document.hidden)
      timer = window.setTimeout(refresh, options.everyMs ?? 20_000)
  }

  const wake = () => {
    if (!document.hidden) void refresh()
    else window.clearTimeout(timer)
  }
  document.addEventListener("visibilitychange", wake)
  window.addEventListener("online", wake)
  retry.addEventListener("click", () => void refresh())
  void refresh()

  return () => {
    gone = true
    window.clearTimeout(timer)
    document.removeEventListener("visibilitychange", wake)
    window.removeEventListener("online", wake)
    root.replaceChildren()
  }
}
