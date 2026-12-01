ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_kind_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_kind_type_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_kind_data_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_account_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_cci_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD COLUMN "alias" text;--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD COLUMN "bank_name" text;--> statement-breakpoint
-- Lo ya guardado pasa solo (lienzo «Cobros sin país», tablero 06): Yape y Plin son billeteras con
-- su nombre, que ya está en «name»; el banco de la lista pasa a su nombre escrito. bank_code queda
-- para la imagen anterior y se quita en la entrega siguiente.
UPDATE "store_payment_method" SET "kind" = 'wallet' WHERE "kind" IN ('yape', 'plin');--> statement-breakpoint
UPDATE "store_payment_method" SET "bank_name" = CASE "bank_code"
  WHEN '002' THEN 'BCP' WHEN '003' THEN 'Interbank' WHEN '011' THEN 'BBVA'
  WHEN '009' THEN 'Scotiabank' WHEN '018' THEN 'Banco de la Nación' WHEN '038' THEN 'BanBif'
  WHEN '035' THEN 'Pichincha' WHEN '023' THEN 'Banco de Comercio' WHEN '053' THEN 'GNB'
  WHEN '056' THEN 'Santander' WHEN '007' THEN 'Citibank' WHEN '803' THEN 'Caja Arequipa'
  WHEN '802' THEN 'Caja Trujillo' WHEN '805' THEN 'Caja Sullana' ELSE "bank_code" END
  WHERE "bank_code" IS NOT NULL AND "bank_name" IS NULL;--> statement-breakpoint
-- El medio de la pasarela se dice «Pago en línea», nunca «link» (los pedidos ya hechos conservan
-- el nombre que copiaron).
UPDATE "store_payment_method" SET "name" = 'Pago en línea' WHERE "kind" = 'link' AND "name" = 'Link de pago (Yape o tarjeta)';--> statement-breakpoint
-- La aplicación escribe los dos datos nuevos (como los de 0054).
GRANT UPDATE (alias, bank_name) ON TABLE store_payment_method TO gestoria_app;--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_bank_name_check" CHECK (char_length(btrim("store_payment_method"."bank_name")) between 1 and 80);--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_alias_check" CHECK (char_length(btrim("store_payment_method"."alias")) between 1 and 80);--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_check" CHECK (kind IN ('wallet','transfer','cash','pos','link','other','yape','plin'));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_type_check" CHECK (case "store_payment_method"."kind"
        when 'wallet' then "store_payment_method"."type_code" = '68' and "store_payment_method"."collection" = 'proof'
        when 'yape' then "store_payment_method"."type_code" = '68' and "store_payment_method"."collection" = 'proof'
        when 'plin' then "store_payment_method"."type_code" = '68' and "store_payment_method"."collection" = 'proof'
        when 'transfer' then "store_payment_method"."type_code" = '30' and "store_payment_method"."collection" = 'proof'
        when 'cash' then "store_payment_method"."type_code" = '10' and "store_payment_method"."collection" = 'on_delivery'
        when 'pos' then "store_payment_method"."type_code" = '48' and "store_payment_method"."collection" = 'on_delivery'
        when 'link' then "store_payment_method"."collection" = 'link'
        else "store_payment_method"."collection" <> 'link' end);--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_data_check" CHECK (("store_payment_method"."kind" <> 'wallet' or (("store_payment_method"."phone" is not null or "store_payment_method"."alias" is not null) and "store_payment_method"."holder" is not null))
        and ("store_payment_method"."kind" not in ('yape', 'plin') or ("store_payment_method"."phone" is not null and "store_payment_method"."holder" is not null))
        and ("store_payment_method"."kind" <> 'transfer' or (("store_payment_method"."bank_name" is not null or "store_payment_method"."bank_code" is not null) and "store_payment_method"."account_number" is not null and "store_payment_method"."holder" is not null)));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_account_check" CHECK ("store_payment_method"."account_number" ~ '^[0-9A-Za-z][0-9A-Za-z -]{3,32}[0-9A-Za-z]$');--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_cci_check" CHECK ("store_payment_method"."cci" ~ '^[0-9A-Z]{5,34}$');