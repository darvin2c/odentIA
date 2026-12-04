-- La devolución, una sola (lienzo «Cambios y devoluciones, en dos»): el saldo a favor y su dinero
-- dejan de ser dos líneas con su plazo y su recojo, y pasan a ser cómo recupera lo que pagó. Se
-- guardan en las mismas columnas, con el mismo plazo y el mismo recojo en las dos.
-- La tienda que daba las dos con plazos o recojos distintos queda con el plazo más corto (nunca
-- promete más de lo que daba) y el recojo del saldo; «lines» sale de lo revisado para que vea
-- «Revisa tu plazo».
UPDATE store_return_policy SET
  credit_days = least(credit_days, refund_days),
  refund_days = least(credit_days, refund_days),
  refund_pickup = credit_pickup,
  reviewed = array_remove(reviewed, 'lines')
WHERE credit_on AND refund_on AND (credit_days <> refund_days OR credit_pickup <> refund_pickup);
--> statement-breakpoint
-- La que daba una sola: la otra copia su plazo y su recojo (no cambia nada de lo que se lee).
UPDATE store_return_policy SET refund_days = credit_days, refund_pickup = credit_pickup
WHERE credit_on AND NOT refund_on;
--> statement-breakpoint
UPDATE store_return_policy SET credit_days = refund_days, credit_pickup = refund_pickup
WHERE refund_on AND NOT credit_on;
