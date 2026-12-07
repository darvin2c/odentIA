/**
 * El respaldo de la carga: lo que trae la página de arranque (`routes/__root.tsx`) hasta que la app
 * monta. Nace oculto y solo aparece si la carga tarda, para que no parpadee arriba sin estilo en
 * cada entrada. Va sin JavaScript a propósito: es justo lo que ve quien no logra cargarlo.
 */
export const BOOT_STYLE = `.boot { max-width: 28rem; margin: 20vh auto 0; padding: 0 1.5rem; font: 15px/1.5 system-ui, sans-serif; color: #44403c; text-align: center; }
.boot-late { visibility: hidden; animation: boot-show 0s 3s forwards; }
@keyframes boot-show { to { visibility: visible; } }`

export function BootFallback() {
  return (
    <div className="boot">
      <div className="boot-late">
        <p>Abriendo gestorIA…</p>
        <details>
          <summary>¿La pantalla sigue sin abrir?</summary>
          <p>
            Revisa tu conexión y{" "}
            {/* biome-ignore lint/a11y/useValidAnchor: `href=""` vuelve a abrir esta misma dirección, sin JavaScript. */}
            <a href="">vuelve a cargar la página</a>. Si el problema continúa, prueba con un
            navegador actualizado.
          </p>
        </details>
      </div>
      <noscript>Para entrar a gestorIA, activa JavaScript en tu navegador.</noscript>
    </div>
  )
}
