import { redirect } from "@tanstack/react-router"
import { hasSession, safeNext } from "./lib/account"
import { readLoginReturn } from "./lib/meta-channels"

/**
 * Lo que comparten varias rutas de `src/routes/`: quién entra y lo que se lee de la dirección. Las
 * pantallas viven fuera de `routes/`; las rutas solo las ponen en su dirección.
 */

/**
 * Con sesión de la cuenta sigue; sin ella, a entrar, volviendo después aquí. Si la cuenta no
 * responde, la pantalla lo dice y deja reintentar: no manda a entrar a quien ya entró.
 */
export async function requireSession({ location }: { location: { href: string } }) {
  if (!(await hasSession())) throw redirect({ to: "/login", search: { next: location.href } })
}

/** Quien ya entró no ve las pantallas de entrar. Si la cuenta no responde, se queda aquí. */
export async function skipIfSignedIn({ search }: { search: Record<string, unknown> }) {
  const signedIn = await hasSession().catch(() => false)
  if (signedIn) {
    const next = safeNext(typeof search.next === "string" ? search.next : null) ?? "/"
    throw redirect({ href: next })
  }
}

/** Lo que va tras `?` tal cual, como texto: las pantallas de entrar y de la cuenta lo leen solas. */
export const plainSearch = (s: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(s)
      .filter(([, v]) => typeof v === "string" || typeof v === "number")
      .map(([k, v]) => [k, String(v)]),
  )

/** Lo que trae la vuelta de Meta en la dirección (`lib/meta-channels.ts`, `readLoginReturn`). */
export const loginReturnSearch = (
  s: Record<string, unknown>,
): { connected?: "1"; choose?: string; finish?: string; error?: string } => {
  const read = readLoginReturn(s)
  return {
    ...(read.connected ? { connected: "1" as const } : {}),
    ...(read.choose ? { choose: read.choose } : {}),
    ...(read.finish ? { finish: read.finish } : {}),
    ...(read.error ? { error: read.error } : {}),
  }
}
