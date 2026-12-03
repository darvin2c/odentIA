// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { groupPlaces, type Place, PlaceSwitcher } from "./place-switcher.js"

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

const dental: Place = {
  id: "1",
  name: "Dental Smile",
  brand: "odentia",
  role: "Recepción",
  href: "https://dental-smile.odentia.test/home",
}
const sonrisa: Place = {
  id: "2",
  name: "Sonrisa Norte",
  brand: "odentia",
  role: "Odontólogo",
  href: "https://sonrisa.odentia.test/home",
}
const pediatria: Place = {
  id: "3",
  name: "Pediatría Los Olivos",
  brand: "latidia",
  role: "Recepción",
  href: "https://olivos.latidia.test/home",
}
const tienda: Place = {
  id: "4",
  name: "Rosita Moda",
  brand: "gestoria",
  role: "Dueña",
  href: "https://app.gestoria.test/tiendas/rosita",
}

function open() {
  fireEvent.click(screen.getByRole("button", { name: /Menú de la clínica$/ }))
}

describe("PlaceSwitcher", () => {
  it("el botón dice el lugar, qué es y el rol, también para el lector de pantalla", () => {
    render(<PlaceSwitcher current={dental} places={[dental]} menuLabel="Menú de la clínica" />)
    const button = screen.getByRole("button", {
      name: "Dental Smile, Clínica dental, Recepción. Menú de la clínica",
    })
    expect(within(button).getByText("Clínica dental · Recepción")).toBeTruthy()
  })

  it("con lugares de un solo tipo, una lista simple de enlaces sin grupos", async () => {
    render(
      <PlaceSwitcher current={dental} places={[dental, sonrisa]} menuLabel="Menú de la clínica" />,
    )
    open()
    const other = await screen.findByRole("menuitem", { name: "Sonrisa Norte, Odontólogo" })
    expect(other.tagName).toBe("A")
    expect(other.getAttribute("href")).toBe(sonrisa.href)
    const here = screen.getByRole("menuitem", { name: "Dental Smile, Recepción, lugar actual" })
    expect(here.getAttribute("aria-current")).toBe("true")
    // Tocar el lugar actual solo cierra el menú: no recarga la página.
    expect(here.tagName).not.toBe("A")
    expect(screen.queryByText(/Clínicas dentales · odentIA/)).toBeNull()
  })

  it("con lugares en otras apps: primero «Tus …» de esta app y después «También tienes», una entrada por app", async () => {
    render(
      <PlaceSwitcher
        current={dental}
        places={[dental, sonrisa, pediatria, tienda]}
        menuLabel="Menú de la clínica"
      />,
    )
    open()
    const groups = await screen.findAllByRole("group")
    const titleOf = (group: HTMLElement) =>
      document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent
    expect(groups.map((group) => titleOf(group))).toEqual([
      "Tus clínicas dentales",
      "También tienes",
    ])
    // Un solo lugar en otra app se abre directo, y dice que se abre allá.
    const store = within(groups[1] as HTMLElement).getByRole("menuitem", {
      name: "Rosita Moda, Tienda, Dueña. Abrir en gestorIA",
    })
    expect(store.getAttribute("href")).toBe(tienda.href)
  })

  it("una app con varios lugares es un submenú que dice cuántos", async () => {
    render(
      <PlaceSwitcher
        current={tienda}
        places={[tienda, dental, sonrisa]}
        menuLabel="Menú de la clínica"
      />,
    )
    open()
    // Sin otra tienda, la lista de esta app no se repite: solo «También tienes».
    const groups = await screen.findAllByRole("group")
    expect(groups).toHaveLength(1)
    const trigger = within(groups[0] as HTMLElement).getByRole("menuitem", {
      name: /odentIA · 2 clínicas dentales/,
    })
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu")
  })

  it("sin otro lugar adonde ir no hay lista; las acciones del lugar van arriba con su aviso", async () => {
    const onSelect = vi.fn()
    render(
      <PlaceSwitcher
        current={dental}
        places={[dental]}
        alert={{ label: "Pago pendiente", tone: "warning" }}
        actions={[
          { label: "Plan y pagos", onSelect, badge: { label: "Pago pendiente", tone: "warning" } },
        ]}
        footerActions={[
          { label: "Cambiar de clínica", href: "https://app.odentia.test/?cambiar=1" },
        ]}
        menuLabel="Menú de la clínica"
      />,
    )
    expect(
      screen.getByRole("button", { name: /, Pago pendiente\. Menú de la clínica$/ }),
    ).toBeTruthy()
    open()
    const items = await screen.findAllByRole("menuitem")
    expect(items.map((item) => item.textContent)).toEqual([
      "Plan y pagos, Pago pendiente",
      "Cambiar de clínica",
    ])
    expect(items[1]?.getAttribute("href")).toBe("https://app.odentia.test/?cambiar=1")
    fireEvent.click(items[0] as HTMLElement)
    expect(onSelect).toHaveBeenCalledOnce()
  })
})

describe("groupPlaces", () => {
  it("agrupa por app, con la del lugar actual primero y las demás en el orden de las marcas", () => {
    expect(
      groupPlaces([tienda, dental, pediatria, sonrisa], "gestoria").map((group) => [
        group.brand,
        group.places.map((place) => place.id),
      ]),
    ).toEqual([
      ["gestoria", ["4"]],
      ["odentia", ["1", "2"]],
      ["latidia", ["3"]],
    ])
  })
})
