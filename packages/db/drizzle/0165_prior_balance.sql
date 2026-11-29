ALTER TABLE "admin"."clinic_import_row" DROP CONSTRAINT "clinic_import_row_kind_check";--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" DROP CONSTRAINT "clinic_import_row_kind_refs_check";--> statement-breakpoint
ALTER TABLE "patient_charge" ADD COLUMN "prior_since" date;--> statement-breakpoint
ALTER TABLE "patient_payment" ADD COLUMN "prior_since" date;--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD CONSTRAINT "clinic_import_row_kind_check" CHECK ("admin"."clinic_import_row"."kind" IN ('paciente','cita','balance'));--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD CONSTRAINT "clinic_import_row_kind_refs_check" CHECK (("admin"."clinic_import_row"."kind" = 'paciente' AND "admin"."clinic_import_row"."contact_id" IS NOT NULL) OR ("admin"."clinic_import_row"."kind" IN ('cita','balance') AND "admin"."clinic_import_row"."patient_id" IS NOT NULL AND "admin"."clinic_import_row"."record_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "patient_charge" ADD CONSTRAINT "patient_charge_prior_check" CHECK ("patient_charge"."prior_since" IS NULL OR ("patient_charge"."patient_id" IS NOT NULL AND "patient_charge"."plan_item_id" IS NULL AND "patient_charge"."budget_item_id" IS NULL AND "patient_charge"."encounter_procedure_id" IS NULL AND "patient_charge"."product_id" IS NULL));--> statement-breakpoint
ALTER TABLE "patient_payment" ADD CONSTRAINT "patient_payment_prior_check" CHECK ("patient_payment"."prior_since" IS NULL OR ("patient_payment"."patient_id" IS NOT NULL AND "patient_payment"."ticket_id" IS NULL AND "patient_payment"."payment_method_id" IS NULL AND "patient_payment"."tender_cents" IS NULL AND "patient_payment"."tax_cents" = 0));--> statement-breakpoint
-- Argos: lo del saldo anterior no es cobrado ni venta, y su deuda cuenta desde la fecha de antes.
CREATE OR REPLACE VIEW argos.cobros AS
SELECT x.momento, (x.momento AT TIME ZONE coalesce(op.timezone, 'UTC'))::date AS dia, x.tipo,
  public.money_major(public.org_money_value(x.cents, x.amount, x.business, x.currency, op.currency, op.second_currency, op.exchange_factor), op.currency) AS importe,
  x.medio, b.name AS sede, CASE WHEN x.patient_id IS NULL THEN 'Venta de mostrador'::text ELSE pp.display_name END AS paciente, x.patient_id AS paciente_id,
  public.money_major(public.org_money_value(x.tax_cents, x.amount, x.business, x.currency, op.currency, op.second_currency, op.exchange_factor), op.currency) AS impuesto,
  CASE WHEN x.entered_currency <> op.currency THEN public.money_major(x.entered, x.entered_currency) END AS importe_otra_moneda,
  CASE WHEN x.entered_currency <> op.currency THEN x.entered_currency END AS otra_moneda
FROM (
  SELECT pay.organization_id, pay.paid_at AS momento, 'pago' AS tipo, pay.amount_cents AS cents, pay.method_name AS medio, pay.branch_id, pay.patient_id,
    pay.tax_cents, pay.amount_cents AS amount, pay.business_cents AS business, pay.currency::text AS currency, COALESCE(pay.tender_cents, pay.amount_cents)::numeric AS entered, COALESCE(pay.tender_currency, pay.currency)::text AS entered_currency
  FROM public.patient_payment pay WHERE pay.prior_since IS NULL
  UNION ALL
  SELECT pay.organization_id, pay.voided_at, 'anulacion', -pay.amount_cents, pay.method_name, pay.branch_id, pay.patient_id, -pay.tax_cents,
    pay.amount_cents AS amount, pay.business_cents AS business, pay.currency::text AS currency, -COALESCE(pay.tender_cents, pay.amount_cents)::numeric, COALESCE(pay.tender_currency, pay.currency)::text
  FROM public.patient_payment pay WHERE pay.voided_at IS NOT NULL AND pay.prior_since IS NULL
  UNION ALL
  SELECT r.organization_id, r.refunded_at, 'devolucion', -r.amount_cents, pay.method_name, pay.branch_id, r.patient_id, -r.tax_cents,
    pay.amount_cents AS amount, pay.business_cents AS business, pay.currency::text AS currency, -COALESCE(r.tender_cents, r.amount_cents)::numeric, COALESCE(pay.tender_currency, pay.currency)::text
  FROM public.patient_payment_refund r JOIN public.patient_payment pay ON pay.organization_id = r.organization_id AND pay.id = r.payment_id
  WHERE pay.prior_since IS NULL
) x
LEFT JOIN public.patient p ON p.organization_id = x.organization_id AND p.id = x.patient_id
LEFT JOIN public.contact pp ON pp.organization_id = p.organization_id AND pp.id = p.person_id
LEFT JOIN public.org_profile op ON op.organization_id = x.organization_id
LEFT JOIN public.branch b ON b.organization_id = x.organization_id AND b.id = x.branch_id;--> statement-breakpoint
CREATE OR REPLACE VIEW argos.ventas AS
 SELECT c.id AS venta_id,
    c.created_at AS cargado_en,
    ((c.created_at AT TIME ZONE COALESCE(op.timezone, 'UTC'::text)))::date AS dia,
    c.patient_id AS paciente_id,
    CASE WHEN c.patient_id IS NULL THEN 'Venta de mostrador'::text ELSE pp.display_name END AS paciente,
    COALESCE(sep.name, spi.name, pr.name, c.description) AS concepto,
        CASE
            WHEN (c.product_id IS NULL) THEN 'tratamiento'::text
            ELSE 'producto'::text
        END AS tipo,
    COALESCE(c.product_quantity, (ep.quantity)::integer, 1) AS cantidad,
    public.money_major(COALESCE(ap.value, (0)::numeric) + public.org_money_value(c.amount_cents - COALESCE(ap.cents, (0)::bigint), NULL, NULL, c.currency, op.currency, op.second_currency, op.exchange_factor), op.currency) AS importe,
    public.money_major(COALESCE(ap.value, (0)::numeric), op.currency) AS pagado,
    public.money_major(public.org_money_value(c.amount_cents - COALESCE(ap.cents, (0)::bigint), NULL, NULL, c.currency, op.currency, op.second_currency, op.exchange_factor), op.currency) AS saldo,
    b.name AS sede,
    u.name AS profesional,
    c.promotion_name AS promocion,
    os.name AS especialidad,
    CASE WHEN c.currency <> op.currency THEN public.money_major(c.amount_cents, c.currency) END AS importe_otra_moneda,
    CASE WHEN c.currency::text <> op.currency THEN c.currency::text END AS otra_moneda
   FROM (((((((((((((((public.patient_charge c
     LEFT JOIN public.patient p ON (((p.organization_id = c.organization_id) AND (p.id = c.patient_id))))
     LEFT JOIN public.contact pp ON (((pp.organization_id = p.organization_id) AND (pp.id = p.person_id))))
     LEFT JOIN public.org_profile op ON ((op.organization_id = c.organization_id)))
     LEFT JOIN public.encounter_procedure ep ON (((ep.organization_id = c.organization_id) AND (ep.id = c.encounter_procedure_id))))
     LEFT JOIN public.encounter e ON (((e.organization_id = c.organization_id) AND (e.id = ep.encounter_id))))
     LEFT JOIN auth."user" u ON ((u.id = e.professional_user_id)))
     LEFT JOIN public.service_catalog sep ON (((sep.organization_id = c.organization_id) AND (sep.id = ep.service_id))))
     LEFT JOIN public.treatment_plan_item pi ON (((pi.organization_id = c.organization_id) AND (pi.id = c.plan_item_id))))
     LEFT JOIN public.service_catalog spi ON (((spi.organization_id = c.organization_id) AND (spi.id = pi.service_id))))
     LEFT JOIN public.product pr ON (((pr.organization_id = c.organization_id) AND (pr.id = c.product_id))))
     LEFT JOIN public.branch b ON (((b.organization_id = c.organization_id) AND (b.id = c.branch_id))))
     LEFT JOIN public.treatment_budget_item bi ON (((bi.organization_id = c.organization_id) AND (bi.id = c.budget_item_id))))
     LEFT JOIN public.service_catalog sx ON (((sx.organization_id = c.organization_id) AND (sx.id = COALESCE(ep.service_id, bi.service_id, pi.service_id)))))
     LEFT JOIN public.org_specialty os ON (((os.organization_id = sx.organization_id) AND (os.id = sx.specialty_id))))
     LEFT JOIN LATERAL ( SELECT sum(a.amount_cents) AS cents,
            sum(public.org_money_value(a.amount_cents, pay.amount_cents, pay.business_cents, pay.currency, op.currency, op.second_currency, op.exchange_factor)) AS value
           FROM (public.patient_payment_application a
             JOIN public.patient_payment pay ON (((pay.organization_id = a.organization_id) AND (pay.id = a.payment_id) AND (pay.voided_at IS NULL))))
          WHERE ((a.organization_id = c.organization_id) AND (a.charge_id = c.id) AND (a.voided_at IS NULL))) ap ON (true))
  WHERE (c.voided_at IS NULL) AND (c.prior_since IS NULL);--> statement-breakpoint
CREATE OR REPLACE VIEW argos.deudas AS
 WITH charge AS (
         SELECT c.organization_id,
            c.patient_id,
            c.currency::text AS currency,
            COALESCE(((c.prior_since + '12:00:00'::time) AT TIME ZONE 'UTC'), c.created_at) AS created_at,
            (c.amount_cents - COALESCE(( SELECT sum(a.amount_cents) AS sum
                   FROM (public.patient_payment_application a
                     JOIN public.patient_payment pay ON (((pay.organization_id = a.organization_id) AND (pay.id = a.payment_id) AND (pay.voided_at IS NULL))))
                  WHERE ((a.organization_id = c.organization_id) AND (a.charge_id = c.id) AND (a.voided_at IS NULL))), (0)::bigint)) AS unpaid
           FROM public.patient_charge c
          WHERE (c.voided_at IS NULL)
        ), credit AS (
         SELECT pay.organization_id,
            pay.patient_id,
            pay.currency::text AS currency,
            (((sum(pay.amount_cents))::numeric - COALESCE(sum(( SELECT sum(a.amount_cents) AS sum
                   FROM public.patient_payment_application a
                  WHERE ((a.organization_id = pay.organization_id) AND (a.payment_id = pay.id) AND (a.voided_at IS NULL)))), (0)::numeric)) - COALESCE(sum(( SELECT sum(r.amount_cents) AS sum
                   FROM public.patient_payment_refund r
                  WHERE ((r.organization_id = pay.organization_id) AND (r.payment_id = pay.id)))), (0)::numeric)) AS cents
           FROM public.patient_payment pay
          WHERE (pay.voided_at IS NULL)
          GROUP BY pay.organization_id, pay.patient_id, (pay.currency::text)
        ), owed AS (
         SELECT ch.organization_id,
            ch.patient_id,
            ch.currency,
            sum(ch.unpaid) FILTER (WHERE (ch.unpaid > 0)) AS unpaid,
            min(ch.created_at) FILTER (WHERE (ch.unpaid > 0)) AS since
           FROM charge ch
          GROUP BY ch.organization_id, ch.patient_id, ch.currency
        ), due AS (
         SELECT o_1.organization_id,
            o_1.patient_id,
            o_1.currency,
            o_1.unpaid,
            o_1.since,
            GREATEST(COALESCE(cr.cents, (0)::numeric), (0)::numeric) AS favor
           FROM (owed o_1
             LEFT JOIN credit cr ON (((cr.organization_id = o_1.organization_id) AND (cr.patient_id = o_1.patient_id) AND (cr.currency = o_1.currency))))
        )
 SELECT o.patient_id AS paciente_id,
    pp.display_name AS paciente,
    public.money_major(public.org_money_value(o.unpaid, NULL, NULL, o.currency, op.currency, op.second_currency, op.exchange_factor), op.currency) AS debe,
    public.money_major(public.org_money_value(o.favor, NULL, NULL, o.currency, op.currency, op.second_currency, op.exchange_factor), op.currency) AS a_favor,
    public.money_major(public.org_money_value(o.unpaid - o.favor, NULL, NULL, o.currency, op.currency, op.second_currency, op.exchange_factor), op.currency) AS saldo,
    (o.since < (now() - '30 days'::interval)) AS vencida,
    ((o.since AT TIME ZONE COALESCE(op.timezone, 'UTC'::text)))::date AS desde,
    ((now())::date - (o.since)::date) AS dias,
    CASE WHEN o.currency <> op.currency THEN public.money_major(o.unpaid - o.favor, o.currency) END AS saldo_otra_moneda,
    CASE WHEN o.currency <> op.currency THEN o.currency END AS otra_moneda
   FROM (((due o
     JOIN public.patient p ON (((p.organization_id = o.organization_id) AND (p.id = o.patient_id))))
     JOIN public.contact pp ON (((pp.organization_id = p.organization_id) AND (pp.id = p.person_id))))
     LEFT JOIN public.org_profile op ON ((op.organization_id = o.organization_id)))
  WHERE (o.unpaid > o.favor);
