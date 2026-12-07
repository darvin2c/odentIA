import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { RiCheckboxCircleLine, RiInformationLine, RiErrorWarningLine, RiCloseCircleLine } from "@remixicon/react"
import { Spinner } from "./spinner.js"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <RiCheckboxCircleLine className="size-4" />
        ),
        info: (
          <RiInformationLine className="size-4" />
        ),
        warning: (
          <RiErrorWarningLine className="size-4" />
        ),
        error: (
          <RiCloseCircleLine className="size-4" />
        ),
        loading: (
          <Spinner className="size-6" aria-hidden />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
          // Sonner pinta su botón de 24 px de alto: con el dedo (`touch:`) mide 44, como todo lo que
          // se toca («Recargar» del aviso de versión nueva, «Deshacer»). Con el mouse queda igual.
          actionButton: "touch:h-11! touch:px-4!",
          cancelButton: "touch:h-11! touch:px-4!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
