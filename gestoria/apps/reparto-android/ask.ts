/**
 * Las explicaciones de los permisos (tablero 05) son pantallas de la app, no avisos del sistema:
 * `device.tsx` y `location.ts` piden una con `ask` y esperan la respuesta; `asks.tsx` la dibuja.
 * Sin nada de React Native, para que la lógica siga probándose sin el celular. De a una: la
 * siguiente espera a que se responda la anterior.
 */

export type Ask =
  /** Antes de que Android pregunte por la ubicación: quién la ve y cuándo. */
  | { kind: "location"; names: string }
  /** La ubicación «todo el tiempo», una vez, después de permitirla. */
  | { kind: "background" }
  /** El ahorro de batería de Android, una vez. */
  | { kind: "battery" }
  /** La ubicación quedó negada para siempre: solo se activa en los ajustes. */
  | { kind: "settings" }
  /** El celular cortó la ubicación con la pantalla apagada. */
  | { kind: "interrupted"; brand: string }

interface Waiting {
  ask: Ask
  resolve: (yes: boolean) => void
}

const line: Waiting[] = []
const listeners = new Set<() => void>()
const tell = () => {
  for (const listener of listeners) listener()
}

/** Muestra la explicación y dice si la persona siguió («Continuar», «Abrir ajustes»…). */
export function ask(question: Ask): Promise<boolean> {
  return new Promise((resolve) => {
    line.push({ ask: question, resolve })
    tell()
  })
}

/** La que se ve ahora, si hay una. */
export function currentAsk(): Ask | null {
  return line[0]?.ask ?? null
}

export function answer(yes: boolean) {
  const first = line.shift()
  first?.resolve(yes)
  tell()
}

/** Sin la pantalla de trabajo (salió de la cuenta), lo que esperaba responde «Ahora no». */
export function dismissAll() {
  while (line.length) line.shift()?.resolve(false)
  tell()
}

export function onAsk(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
