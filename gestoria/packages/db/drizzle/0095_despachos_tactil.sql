-- Despachos táctil (lienzo de Despachos, decisiones 20 y 21). Lo que la asignación sola de
-- gestorIA mira además de la zona:
--
-- 1. Los feriados de la tienda (`store_holiday`): un día por fila, con su nombre. Sofi no ofrece ese
--    día y lo que ya salía ese día queda en «Te toca».
-- 2. Cuántas entregas lleva como mucho un repartidor en una franja (`store_courier.per_slot`): la
--    franja llena avisa, no prohíbe. Sin el dato, no hay aviso.
-- 3. «Kevin no viene hoy» (`courier_absence`): ese día no se le asigna nada; sus entregas se
--    repartieron cuando una persona confirmó «Hacerlo así».
CREATE TABLE "courier_absence" (
	"store_id" uuid NOT NULL,
	"courier_id" uuid NOT NULL,
	"day" date NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_absence_pkey" PRIMARY KEY("store_id","courier_id","day")
);
--> statement-breakpoint
CREATE TABLE "store_holiday" (
	"store_id" uuid NOT NULL,
	"day" date NOT NULL,
	"name" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_holiday_pkey" PRIMARY KEY("store_id","day"),
	CONSTRAINT "store_holiday_name_check" CHECK (char_length(btrim("store_holiday"."name")) between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "store_courier" ADD COLUMN "per_slot" smallint;--> statement-breakpoint
ALTER TABLE "courier_absence" ADD CONSTRAINT "courier_absence_courier_fkey" FOREIGN KEY ("store_id","courier_id") REFERENCES "public"."store_courier"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_holiday" ADD CONSTRAINT "store_holiday_store_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_courier" ADD CONSTRAINT "store_courier_per_slot_check" CHECK ("store_courier"."per_slot" is null or "store_courier"."per_slot" between 1 and 99);