// /llms.txt de cada web (formato de llmstxt.org: título, resumen y secciones con enlaces, cada uno con
// sus hechos): para que un asistente de IA cuente qué hace el producto sin tener que adivinarlo. Se arma
// con los mismos datos de las páginas (el menú, la portada y las del odontograma), así no se
// desactualiza. Sin cifras de precio: esas viven en /precios.
import { PAGES } from "./pages-data"
import { ofProduct, WORDS } from "./product"
import { HOME_META, mainNav, type NavEntry } from "./site"

/** Las páginas que se cuentan con sus preguntas: las del odontograma, solo en odentIA. */
const DETAILED = ofProduct({
  dental: [
    { title: "Odontograma digital", page: PAGES.odontograma },
    { title: "Odontograma NTS 188-MINSA (clínicas de Perú)", page: PAGES.odontogramaPeru },
    { title: "Periodontograma digital", page: PAGES.periodontograma },
  ],
  medical: [],
  optical: [],
})

export function llmsText(site: URL): string {
  const link = (label: string, path: string, facts: string) =>
    `- [${label}](${new URL(path, site)}): ${facts}`
  const menu = (entry: NavEntry) =>
    (entry.menu?.items ?? []).map((item) => link(item.label, item.href, item.text))
  const sections: Array<[string, string[]]> = [
    ...mainNav
      .filter((entry) => entry.menu)
      .map((entry): [string, string[]] => [entry.label, menu(entry)]),
    [
      "Más",
      mainNav
        .filter((entry) => !entry.menu)
        .map((entry) =>
          link(
            entry.label,
            entry.href,
            entry.href === "/precios"
              ? "Cuánto se paga: lo que hacen los agentes; el sistema, incluido."
              : "WhatsApp, Instagram, Messenger, Telegram, el chat de la web y el correo en una sola ficha por persona.",
          ),
        ),
    ],
    ...DETAILED.map(({ title, page }): [string, string[]] => [
      title,
      [
        link(page.title, page.path, page.description),
        ...page.faq.map((item) => link(item.q, `${page.path}#preguntas`, item.a)),
      ],
    ]),
  ]
  return [
    `# ${WORDS.name}`,
    "",
    `> ${HOME_META.description}`,
    "",
    ...sections.flatMap(([title, lines]) => [`## ${title}`, "", ...lines, ""]),
  ].join("\n")
}
