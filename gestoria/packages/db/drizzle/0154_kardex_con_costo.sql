ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_kind_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_sign_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_reason_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_cost_check";--> statement-breakpoint
ALTER TABLE "product_variant" ADD COLUMN "cost_cents" integer;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD COLUMN "average_cents" integer;--> statement-breakpoint
ALTER TABLE "product_variant" ADD CONSTRAINT "product_variant_cost_check" CHECK ("product_variant"."cost_cents" is null or "product_variant"."cost_cents" >= 0);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_kind_check" CHECK (kind IN ('entry','sale','cancellation','adjustment','return','damaged','warranty','cost_correction'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_sign_check" CHECK (case "stock_movement"."kind" when 'entry' then "stock_movement"."quantity" > 0 when 'cancellation' then "stock_movement"."quantity" > 0 when 'return' then "stock_movement"."quantity" > 0 when 'sale' then "stock_movement"."quantity" < 0 when 'damaged' then "stock_movement"."quantity" < 0 when 'warranty' then "stock_movement"."quantity" < 0 when 'cost_correction' then "stock_movement"."quantity" = 0 else "stock_movement"."quantity" <> 0 end);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reason_check" CHECK (("stock_movement"."kind" not in ('adjustment','return','damaged','warranty','cost_correction') or char_length(btrim(coalesce("stock_movement"."reason", ''))) >= 3) and ("stock_movement"."reason" is null or char_length("stock_movement"."reason") <= 300));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_cost_check" CHECK (("stock_movement"."unit_cost_cents" is null or "stock_movement"."unit_cost_cents" >= 0) and ("stock_movement"."average_cents" is null or "stock_movement"."average_cents" >= 0) and ("stock_movement"."kind" <> 'cost_correction' or "stock_movement"."unit_cost_cents" > 0));--> statement-breakpoint
-- El costo sale solo del kardex (lienzo del kardex): cada movimiento pone al día el stock y el costo
-- promedio de la variante, y anota el costo de sus unidades y el promedio que quedó.
-- - Lo que entra trae su costo (una compra, si se escribió; lo que vuelve, el costo con que salió)
--   o, sin él, el promedio de ese momento. Si no había costo o no había stock, su costo es el nuevo
--   promedio; si no, el promedio ponderado.
-- - Lo que sale lleva el promedio, sin cambiarlo. La venta de un pedido deja ese costo en sus líneas:
--   el costo de una venta es el del momento en que sale del stock.
-- - Una corrección de costo no mueve unidades: lleva el promedio al costo escrito, solo con stock.
CREATE OR REPLACE FUNCTION stock_movement_apply() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  next_stock integer;
  gone timestamptz;
  had integer;
  average integer;
  order_number integer;
BEGIN
  SELECT removed_at, stock, cost_cents INTO gone, had, average FROM product_variant
    WHERE id = NEW.variant_id AND store_id = NEW.store_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'la variante no es de esta tienda' USING ERRCODE = '23503';
  END IF;
  -- Una variante quitada ya no recibe ni vende; solo vuelve lo de una venta anulada o devuelta (y lo
  -- devuelto con falla sale como dañado o garantía).
  IF gone IS NOT NULL AND NEW.kind NOT IN ('cancellation', 'return', 'damaged', 'warranty') THEN
    RAISE EXCEPTION 'la variante ya no se vende' USING ERRCODE = '23514',
      CONSTRAINT = 'stock_movement_removed_check';
  END IF;
  IF NEW.kind = 'cost_correction' THEN
    IF had <= 0 THEN
      RAISE EXCEPTION 'sin stock no hay costo que corregir' USING ERRCODE = '23514',
        CONSTRAINT = 'stock_movement_cost_correction_check';
    END IF;
    average := NEW.unit_cost_cents;
  ELSIF NEW.quantity > 0 THEN
    -- 0 no es un costo: entra como sin costo (al promedio).
    IF NEW.unit_cost_cents = 0 THEN
      NEW.unit_cost_cents := NULL;
    END IF;
    -- Lo que vuelve de una venta anulada o devuelta entra con el costo con que salió: el de las
    -- ventas de esa variante en ese pedido o, en un cambio, en el pedido entregado.
    IF NEW.unit_cost_cents IS NULL AND NEW.kind IN ('cancellation', 'return')
      AND NEW.reference ~ '^Pedido [0-9]+' THEN
      order_number := substring(NEW.reference FROM '^Pedido ([0-9]+)')::integer;
      SELECT round(sum(-m.quantity::numeric * m.unit_cost_cents) / nullif(sum(-m.quantity), 0))::integer
        INTO NEW.unit_cost_cents
        FROM stock_movement m
        JOIN sale_order o ON o.store_id = NEW.store_id AND NOT o.test
          AND o.number = substring(m.reference FROM '^Pedido ([0-9]+)')::integer
        WHERE m.store_id = NEW.store_id AND m.variant_id = NEW.variant_id AND m.kind = 'sale'
          AND m.unit_cost_cents IS NOT NULL AND m.reference ~ '^Pedido [0-9]+'
          AND (o.number = order_number OR o.id = (
            SELECT x.exchange_of_id FROM sale_order x
            WHERE x.store_id = NEW.store_id AND x.number = order_number AND NOT x.test));
    END IF;
    IF NEW.unit_cost_cents IS NULL THEN
      NEW.unit_cost_cents := average;
    ELSIF average IS NULL OR had <= 0 THEN
      average := NEW.unit_cost_cents;
    ELSE
      average := round(
        (had::numeric * average + NEW.quantity::numeric * NEW.unit_cost_cents) / (had + NEW.quantity)
      )::integer;
    END IF;
  ELSE
    NEW.unit_cost_cents := average;
  END IF;
  UPDATE product_variant SET stock = stock + NEW.quantity, cost_cents = average, updated_at = now()
    WHERE id = NEW.variant_id AND store_id = NEW.store_id
    RETURNING stock INTO next_stock;
  NEW.balance := next_stock;
  NEW.average_cents := average;
  -- La referencia de una venta es «Pedido 0147» o «Pedido 0147 · cambio 1» (`stockReference`).
  IF NEW.kind = 'sale' AND NEW.reference ~ '^Pedido [0-9]+' THEN
    order_number := substring(NEW.reference FROM '^Pedido ([0-9]+)')::integer;
    UPDATE sale_order_line l SET unit_cost_cents = average, cost_captured = true
      FROM sale_order o
      WHERE o.id = l.order_id AND o.store_id = NEW.store_id AND o.number = order_number
        AND NOT o.test AND l.store_id = NEW.store_id AND l.variant_id = NEW.variant_id;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stock_movement_apply() FROM PUBLIC;--> statement-breakpoint
-- El costo de partida: cada variante arranca con el costo que la ficha mostraba (el más nuevo entre
-- el escrito a mano y la última entrada con costo). Con stock, queda en su kardex como una
-- corrección «Costo de partida»; sin stock, solo en la variante.
WITH start AS (
  SELECT p.id AS product_id, (
    SELECT c.cost FROM (
      SELECT p.cost_cents AS cost, p.cost_set_at AS at, p.id AS id WHERE p.cost_set_at IS NOT NULL
      UNION ALL
      SELECT m.unit_cost_cents, m.created_at, m.id FROM stock_movement m
      JOIN product_variant v ON v.id = m.variant_id
      WHERE v.product_id = p.id AND m.kind = 'entry' AND m.unit_cost_cents IS NOT NULL
    ) c ORDER BY c.at DESC, c.id DESC LIMIT 1
  ) AS cost
  FROM product p
)
UPDATE product_variant v SET cost_cents = start.cost
  FROM start WHERE start.product_id = v.product_id AND start.cost > 0;--> statement-breakpoint
INSERT INTO stock_movement (store_id, variant_id, kind, quantity, unit_cost_cents, reason, actor_user_id)
  SELECT store_id, id, 'cost_correction', 0, cost_cents, 'Costo de partida', 'gestoria'
  FROM product_variant
  WHERE removed_at IS NULL AND stock > 0 AND cost_cents > 0;
