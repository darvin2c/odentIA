import { readText, type TextInline } from "@odentia/text-format"
import { cn } from "cn"
import * as React from "react"

/*
 * Mostrar un texto con formato (negrita, cursiva, tachado y listas de un nivel; con `links`,
 * enlaces https y mailto). No carga el editor: lee lo guardado con el lector común y pinta
 * elementos de React. Nunca arma HTML con lo que escribió alguien: un `<script>` se ve como texto.
 */

function Inline({ nodes }: { nodes: readonly TextInline[] }) {
  return nodes.map((node, index) => {
    if (node.kind === "text") return <React.Fragment key={index}>{node.text}</React.Fragment>
    if (node.kind === "link")
      return (
        <a
          key={index}
          href={node.href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="font-medium text-primary underline underline-offset-2"
        >
          {node.text}
        </a>
      )
    const children = <Inline nodes={node.children} />
    if (node.kind === "strong") return <strong key={index} className="font-semibold">{children}</strong>
    if (node.kind === "em") return <em key={index}>{children}</em>
    return <s key={index}>{children}</s>
  })
}

export interface FormattedTextProps extends Omit<React.ComponentProps<"div">, "children"> {
  /** El texto guardado, con marcas. */
  value: string | null | undefined
  /** Enlaces con texto y direcciones sueltas (vitrina, correo). */
  links?: boolean
}

function FormattedText({ value, links, className, ...props }: FormattedTextProps) {
  const blocks = React.useMemo(() => readText(value, { links }), [value, links])
  if (!blocks.length) return null
  return (
    <div data-slot="formatted-text" className={cn("space-y-2 break-words", className)} {...props}>
      {blocks.map((block, index) => {
        if (block.kind === "paragraph")
          return (
            <p key={index}>
              {block.lines.map((line, at) => (
                <React.Fragment key={at}>
                  {at ? <br /> : null}
                  <Inline nodes={line} />
                </React.Fragment>
              ))}
            </p>
          )
        const items = block.items.map((item, at) => (
          <li key={at}>
            <Inline nodes={item} />
          </li>
        ))
        return block.ordered ? (
          <ol key={index} start={block.start === 1 ? undefined : block.start} className="list-decimal space-y-1 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={index} className="list-disc space-y-1 pl-5">
            {items}
          </ul>
        )
      })}
    </div>
  )
}

export { FormattedText }
