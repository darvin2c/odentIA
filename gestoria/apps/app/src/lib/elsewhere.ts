import type { BrandId } from "@odentia/ui"
import type { AlsoHaveGroup, Place } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { z } from "zod"
import { ACCOUNT_API } from "./account"

/**
 * Las clínicas de la persona en las otras apps del grupo (odentIA, latidIA, vistIA), para
 * «También tienes» y el selector (lienzo «Una administración, una puerta en cada app», tableros
 * 5 y 6; ADR 0255). La cuenta es una sola: ella las sabe y arma la dirección, que abre la
 * clínica en su dominio con la misma sesión. gestorIA no guarda nada de las clínicas.
 */
const clinicSchema = z.object({
  app: z.enum(["odentia", "latidia", "vistia"]),
  id: z.string(),
  name: z.string(),
  role: z.string(),
  href: z.string().url(),
})

export function useElsewhere() {
  return useQuery({
    queryKey: ["cuenta", "clinics"],
    queryFn: async (): Promise<Place[]> => {
      // Sin la cuenta configurada (en local, sin la API de las clínicas) no hay otras apps.
      if (!ACCOUNT_API) return []
      // Con un tope: si la cuenta no contesta, «Elige tu tienda» sigue sin el bloque.
      const res = await fetch(`${ACCOUNT_API}/api/account/clinics`, {
        credentials: "include",
        signal: AbortSignal.timeout(5_000),
      })
      if (!res.ok) throw new Error(`La cuenta respondió ${res.status}`)
      const body = z.object({ data: z.array(clinicSchema) }).parse(await res.json())
      return body.data.map((clinic) => ({
        id: clinic.id,
        name: clinic.name,
        brand: clinic.app,
        role: clinic.role,
        href: clinic.href,
      }))
    },
    staleTime: 60_000,
    retry: false,
  })
}

const APP_ORDER: readonly BrandId[] = ["odentia", "latidia", "vistia"]

/** Los lugares de otras apps, una fila por app en el orden de siempre. */
export function elsewhereGroups(places: readonly Place[]): AlsoHaveGroup[] {
  return APP_ORDER.map((brand) => ({
    brand,
    places: places.filter((place) => place.brand === brand),
  })).filter((group) => group.places.length > 0)
}
