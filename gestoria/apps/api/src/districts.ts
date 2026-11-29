import { allDistricts, type CityArea, provinceOf, provinces } from "./geo/geo.js"

/**
 * El distrito que nombra una clienta (lienzo «Entregas con un mapa real», decisión 12). Los
 * distritos son los del INEI, con su código UBIGEO (departamento, provincia y distrito, dos cifras
 * cada uno; 15 01 es Lima, provincia de Lima; 07 01 es la Provincia Constitucional del Callao), de
 * `geo/peru/`. Ojo: RENIEC usa otros códigos (Lima 140101); aquí van siempre los del INEI.
 *
 * Sofi entiende primero los distritos de la ciudad de la tienda: en Arequipa, «Miraflores» es el de
 * Arequipa, no el de Lima. Si el nombre es de otra ciudad, lo dice para que pregunte o ofrezca la
 * agencia. Los alias son como lo escribe una clienta («SJL», «Surco», «Cercado»): nadie los escribe
 * en la tienda; lo que guarda la tienda son siempre códigos.
 */

/** Cómo lo dicen las clientas, además del nombre entero. */
const ALIASES: Record<string, string[]> = {
  // Lima y el Callao
  "150101": ["cercado", "cercado de lima", "lima cercado", "centro de lima"],
  "150103": ["ate vitarte", "vitarte"],
  "150111": ["agustino"],
  "150114": ["molina"],
  "150115": ["victoria", "gamarra"],
  "150117": ["olivos"],
  "150118": ["chosica", "lurigancho chosica"],
  "150120": ["magdalena"],
  "150132": ["sjl", "san juan de lurigancho"],
  "150133": ["sjm"],
  "150135": ["smp"],
  "150138": ["santa maria"],
  "150140": ["surco"],
  "150142": ["ves"],
  "150143": ["vmt"],
  "070101": ["callao cercado", "cercado del callao", "el callao"],
  "070103": ["carmen de la legua"],
  // Arequipa
  "040101": ["cercado de arequipa", "arequipa cercado", "centro de arequipa"],
  "040102": ["selva alegre"],
  "040104": ["cerro"],
  "040107": ["hunter"],
  "040129": ["bustamante", "jlbyr", "jose luis bustamante"],
}

export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

interface Named {
  code: string
  name: string
  words: string[]
}

let named: Named[] | null = null
function namesOf(): Named[] {
  named ??= allDistricts().map((d) => ({
    code: d.u,
    name: d.n,
    words: [
      plain(d.n),
      // «Lurigancho (Chosica)»: también sin lo de entre paréntesis.
      plain(d.n.replace(/\s*\(.*\)$/, "")),
      ...(ALIASES[d.u] ?? []).map(plain),
    ],
  }))
  return named
}

export type DistrictRead =
  /** De la ciudad de la tienda. */
  | { kind: "local"; code: string; name: string }
  /** De otra ciudad del Perú: va por agencia o se le pregunta. */
  | { kind: "elsewhere"; code: string; name: string; province: string }

function one(list: Named[]): Named | null {
  return list.length === 1 ? list[0]! : null
}

/**
 * El distrito que nombra una clienta, en sus palabras («surco», «SJL», «San Juan de
 * Lurigancho»): primero entre los de la ciudad de la tienda, después en el resto del Perú. Null si
 * no se entiende o puede ser más de uno: entonces se le pregunta. El nombre de la ciudad a secas
 * («Lima» en Lima, «Arequipa» en Arequipa) suele ser la ciudad y no el distrito del centro: se
 * pregunta, salvo que diga «Cercado».
 */
export function districtFromWords(words: string, city?: CityArea | null): DistrictRead | null {
  const wanted = plain(words).replace(/^(el distrito de|distrito de|en|a|al) /, "")
  if (!wanted) return null
  const local = new Set((city?.provinces ?? []).map((p) => p.code))
  const all = namesOf()
  const mine = all.filter((d) => local.has(d.code.slice(0, 4)))
  // «Lima» en Lima: la ciudad, no el Cercado. «Callao» en Lima sí es el Callao.
  if (city?.home && plain(city.home.name) === wanted) return null
  const exact = (list: Named[]) => list.filter((d) => d.words.includes(wanted))
  const partial = (list: Named[]) =>
    wanted.length >= 4 ? list.filter((d) => d.words[0]!.includes(wanted)) : []
  const here = one(exact(mine)) ?? (exact(mine).length > 1 ? null : one(partial(mine)))
  if (here) return { kind: "local", code: here.code, name: here.name }
  if (exact(mine).length > 1) return null
  const rest = all.filter((d) => !local.has(d.code.slice(0, 4)))
  const there = one(exact(rest))
  if (there)
    return {
      kind: "elsewhere",
      code: there.code,
      name: there.name,
      province: provinceOf(there.code)?.name ?? "",
    }
  return null
}

/**
 * El distrito que se nombra dentro de una frase de la clienta («¿cuánto a Surco?»), para «Así lo
 * dice Sofi» de Entregas: primero los de su ciudad (el nombre más largo gana: «San Juan de
 * Miraflores» antes que «Miraflores»); después el nombre de otra ciudad del Perú («¿envían a
 * Cusco?») o un distrito de otra ciudad con nombre largo y único. Una palabra suelta que también
 * es un distrito lejano («Mala», «Yura» en Lima) no cuenta.
 */
export function districtInText(text: string, city?: CityArea | null): DistrictRead | null {
  const w = ` ${plain(text)} `
  const local = new Set((city?.provinces ?? []).map((p) => p.code))
  const home = city?.home ? plain(city.home.name) : null
  const all = namesOf()
  const mine = all
    .filter((d) => local.has(d.code.slice(0, 4)))
    .flatMap((d) => d.words.map((word) => ({ d, word })))
    .filter(({ word }) => word && word !== home)
    .sort((a, b) => b.word.length - a.word.length)
  const found = mine.find(({ word }) => w.includes(` ${word} `))
  if (found) return { kind: "local", code: found.d.code, name: found.d.name }
  // Otra ciudad, solo dicha como lugar («a Cusco», «en Trujillo», «para Piura»): «la Av. Grau» no.
  const asPlace = (name: string) =>
    new RegExp(`(?:^| )(?:a|en|para|hasta|hacia|de) ${name}(?: |$)`).test(w)
  for (const province of provincesOutside(local)) {
    if (asPlace(plain(province.name)))
      return {
        kind: "elsewhere",
        code: `${province.code}01`,
        name: province.name,
        province: province.name,
      }
  }
  const far = all
    .filter((d) => !local.has(d.code.slice(0, 4)) && plain(d.name).length >= 7)
    .filter((d) => asPlace(plain(d.name)))
  const only = one(far)
  return only
    ? {
        kind: "elsewhere",
        code: only.code,
        name: only.name,
        province: provinceOf(only.code)?.name ?? "",
      }
    : null
}

function provincesOutside(local: Set<string>) {
  return provinces().filter((p) => !local.has(p.code))
}
