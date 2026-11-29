/**
 * Lo que la regla de la tienda no deja hacer en una herramienta de Sofi: vuelve como respuesta para
 * el modelo («ese pedido no es de esta conversación»), no como error, y Sofi lo dice y sigue.
 */
export class ToolProblem extends Error {
  constructor(
    message: string,
    public readonly code = "NO_SE_PUEDE",
  ) {
    super(message)
  }
}
