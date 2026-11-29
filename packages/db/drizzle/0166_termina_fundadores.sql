-- Termina el programa Fundadores (ADR 0247): el alta es libre y el plan Fundadores queda como un plan
-- especial que asigna la administración. Se apaga «Mostrar en la web» en los planes por invitación
-- (los que tienen lugares), para que la web, Kairós y el correo de las guías muestren solo el plan de
-- lista. Las clínicas que ya están en esos planes no cambian.
UPDATE admin.saas_plan SET show_on_web = false, updated_at = now() WHERE seat_limit IS NOT NULL AND show_on_web;
--> statement-breakpoint
-- La API nueva ya no lee cómo se abren las clínicas; se deja abierta en odentIA y latidIA para que
-- la de antes, mientras se publica la nueva, tampoco pida invitación. vistIA no cambia aquí.
UPDATE admin.saas_signup_policy SET mode = 'abierta', medical_mode = 'abierta', updated_at = now();
--> statement-breakpoint
-- El código deja de leer saas_signup_policy, saas_plan.seat_limit y
-- saas_commercial_terms.waitlist_answer_days, pero aquí no se borra nada: `migrate` corre antes de
-- levantar la API y la de antes aún las lee. Se borran en el cambio siguiente. La columna que no
-- admite nulos recibe un valor por defecto para que la API nueva guarde condiciones sin nombrarla.
ALTER TABLE "admin"."saas_commercial_terms" ALTER COLUMN "waitlist_answer_days" SET DEFAULT 2;
--> statement-breakpoint
ALTER TABLE "admin"."saas_commercial_terms" DROP CONSTRAINT "saas_commercial_terms_limits_check";
--> statement-breakpoint
ALTER TABLE "admin"."saas_plan" DROP CONSTRAINT "saas_plan_founders_check";
--> statement-breakpoint
ALTER TABLE "admin"."saas_commercial_terms" ADD CONSTRAINT "saas_commercial_terms_limits_check" CHECK ("admin"."saas_commercial_terms"."conversation_window_hours" BETWEEN 1 AND 72
        AND "admin"."saas_commercial_terms"."recovery_window_days" BETWEEN 1 AND 30
        AND "admin"."saas_commercial_terms"."review_auto_percent" BETWEEN 0 AND 30
        AND "admin"."saas_commercial_terms"."review_answer_days" BETWEEN 1 AND 10
        AND "admin"."saas_commercial_terms"."review_read_days" BETWEEN 1 AND 30
        AND "admin"."saas_commercial_terms"."payment_days" BETWEEN 1 AND 30
        AND "admin"."saas_commercial_terms"."grace_days" BETWEEN 1 AND 30
        AND "admin"."saas_commercial_terms"."proof_extension_days" BETWEEN 0 AND 10
        AND "admin"."saas_commercial_terms"."proof_extension_max" BETWEEN 0 AND 3
        AND "admin"."saas_commercial_terms"."half_cycle_days" BETWEEN 7 AND 21
        AND "admin"."saas_commercial_terms"."trial_days" BETWEEN 7 AND 90
        AND "admin"."saas_commercial_terms"."warn_percent" BETWEEN 50 AND 99
        AND "admin"."saas_commercial_terms"."alarm_percent" BETWEEN 50 AND 99
        AND "admin"."saas_commercial_terms"."warn_percent" < "admin"."saas_commercial_terms"."alarm_percent"
        AND "admin"."saas_commercial_terms"."commission_months" BETWEEN 1 AND 36
        AND "admin"."saas_commercial_terms"."discount_notice_days" BETWEEN 1 AND 30
        AND "admin"."saas_commercial_terms"."guarantee_notice_days" BETWEEN 1 AND 60);
--> statement-breakpoint
ALTER TABLE "admin"."saas_plan" ADD CONSTRAINT "saas_plan_guarantee_check" CHECK ("admin"."saas_plan"."guarantee_months" IS NULL OR "admin"."saas_plan"."guarantee_months" BETWEEN 1 AND 120);
