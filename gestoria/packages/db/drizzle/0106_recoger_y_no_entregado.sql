-- gestorIA Reparto, segunda parte (ADR 0247): «Recoger» (el recojo de un cambio o una devolución) y
-- «No se entregó» desde la app del repartidor. Las dos son las operaciones de Despachos; lo único
-- nuevo en la base es que `courier_action` acepta esas dos acciones, para que una clave reenviada
-- no las repita. Las reglas, en `0107_reglas_recoger_y_no_entregado.sql`.
ALTER TABLE "courier_action" DROP CONSTRAINT "courier_action_kind_check";--> statement-breakpoint
ALTER TABLE "courier_action" ADD CONSTRAINT "courier_action_kind_check" CHECK (kind IN ('shipped','delivered','proof','agency','picked_up','not_delivered'));
