import type { DemoStoreKind } from "@gestoria/db"
import { BEAUTY } from "./beauty.js"
import { CLOTHING } from "./clothing.js"
import { FOOTWEAR } from "./footwear.js"
import type { DemoRecipe } from "./recipe.js"

/** La receta de cada tipo de tienda de demo (ADR 0254). Un tipo nuevo suma aquí la suya. */
export const DEMO_RECIPES: Record<DemoStoreKind, DemoRecipe> = {
  footwear: FOOTWEAR,
  clothing: CLOTHING,
  beauty: BEAUTY,
}
