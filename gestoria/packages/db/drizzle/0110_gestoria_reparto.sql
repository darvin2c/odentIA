-- gestorIA Reparto (tablero 23 del lienzo principal; ADR 0247): la app del repartidor, con la misma
-- cuenta, la misma API y esta misma base. Sin estados nuevos en el pedido: el repartidor mueve sus
-- pedidos con las mismas operaciones que Despachos (`pedidos.ts`). Las reglas, en
-- `0111_reglas_gestoria_reparto.sql`.
--
-- 1. Su perfil (`courier_profile`): uno por persona, para todas sus tiendas.
-- 2. La invitación de un solo uso (`courier_invitation`): solo la huella del código.
-- 3. Cuándo el repartidor de fuera quedó enlazado a su cuenta (`store_courier.linked_at`).
-- 4. Las fotos que toma en la calle y no son de un pago (`order_photo`): en el bucket (ADR 0236).
-- 5. Lo que marcó, por la clave de su app (`courier_action`): con poca señal lo envía otra vez y no
--    se hace dos veces.
CREATE TABLE "courier_action" (
	"key" uuid NOT NULL,
	"user_id" text NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_action_pkey" PRIMARY KEY("user_id","key"),
	CONSTRAINT "courier_action_kind_check" CHECK (kind IN ('shipped','delivered','proof','agency'))
);
--> statement-breakpoint
CREATE TABLE "courier_invitation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"courier_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"shared_at" timestamp with time zone,
	"shared_by" text,
	"accepted_at" timestamp with time zone,
	"accepted_by" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	CONSTRAINT "courier_invitation_check" CHECK ("courier_invitation"."code_hash" ~ '^[0-9a-f]{64}$' and "courier_invitation"."expires_at" > "courier_invitation"."created_at" and (("courier_invitation"."shared_at" is null) = ("courier_invitation"."shared_by" is null)) and ("courier_invitation"."accepted_at" is null or "courier_invitation"."accepted_by" is not null) and ("courier_invitation"."revoked_at" is null or "courier_invitation"."revoked_by" is not null) and ("courier_invitation"."accepted_at" is null or "courier_invitation"."revoked_at" is null))
);
--> statement-breakpoint
CREATE TABLE "courier_profile" (
	"user_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"vehicle" text DEFAULT '' NOT NULL,
	"plate" text DEFAULT '' NOT NULL,
	"photo_key" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_profile_check" CHECK (char_length(btrim("courier_profile"."name")) between 1 and 80 and char_length("courier_profile"."vehicle") <= 60 and "courier_profile"."plate" ~ '^[A-Z0-9-]{0,10}$' and ("courier_profile"."photo_key" is null or "courier_profile"."photo_key" ~ '^[a-z0-9/-]{1,200}$'))
);
--> statement-breakpoint
CREATE TABLE "order_photo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_photo_check" CHECK (kind IN ('agency') and content_type IN ('image/jpeg','image/png','image/webp') and "order_photo"."object_key" ~ '^[a-z0-9/-]{1,200}$' and "order_photo"."size_bytes" between 1 and 8000000)
);
--> statement-breakpoint
ALTER TABLE "store_event" DROP CONSTRAINT "store_event_action_check";--> statement-breakpoint
ALTER TABLE "store_courier" ADD COLUMN "linked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "courier_action" ADD CONSTRAINT "courier_action_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_invitation" ADD CONSTRAINT "courier_invitation_courier_fkey" FOREIGN KEY ("store_id","courier_id") REFERENCES "public"."store_courier"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_profile" ADD CONSTRAINT "courier_profile_user_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."account_copy"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_photo" ADD CONSTRAINT "order_photo_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "courier_invitation_code_uidx" ON "courier_invitation" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "courier_invitation_open_uidx" ON "courier_invitation" USING btree ("courier_id") WHERE accepted_at is null and revoked_at is null;--> statement-breakpoint
CREATE INDEX "order_photo_order_idx" ON "order_photo" USING btree ("order_id","created_at");--> statement-breakpoint
ALTER TABLE "store_event" ADD CONSTRAINT "store_event_action_check" CHECK (action IN ('store.created','invitation.created','invitation.canceled','invitation.accepted','invitation.sent','team.role','team.removed','account.closed','settings.payment','settings.delivery','catalog.product','catalog.sheet','settings.sofi','support.requested','support.accepted','support.rejected','support.removed','support.entered','support.left','settings.store','settings.brand','catalog.template','catalog.bulk_load','courier.added','courier.changed','courier.removed','courier.invited','courier.joined','courier.left','settings.whatsapp','conversation.customer_linked','conversation.customer_unlinked'));