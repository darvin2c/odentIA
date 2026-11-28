-- Las reglas de «Datos de la tienda» (lienzo aprobado el 28 nov 2026).
--
-- La tienda: los impuestos, el contacto, las letras del pedido y la moneda los cambia quien tiene
-- `configuracion` (lo decide el servidor) en la tienda en la que está; Sofi y Argos no
-- (`store_no_agent_change`, 0023). La moneda se cambia solo sin ventas: lo comprueba la aplicación.
GRANT UPDATE (currency, tax_regime, tax_id, legal_name, fiscal_address, contact_whatsapp, contact_email, social_instagram, social_tiktok, social_facebook, order_prefix) ON TABLE store TO gestoria_app;--> statement-breakpoint

-- Los pedidos de antes: sus importes son de la moneda de su tienda. No tenían régimen ni letras.
UPDATE sale_order o SET currency = s.currency FROM store s WHERE s.id = o.store_id;--> statement-breakpoint

-- Cada pedido nace con la moneda, el régimen (solo una tienda de Perú) y las letras que su tienda
-- tiene ese día. Lo pone la base, para cualquier camino que lo cree, y la aplicación no puede
-- cambiarlos después (no tiene permiso de escribir esas columnas).
CREATE FUNCTION sale_order_stamp() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  SELECT s.currency, CASE WHEN s.country = 'PE' THEN s.tax_regime END, s.order_prefix
    INTO NEW.currency, NEW.tax_regime, NEW.number_prefix
    FROM store s WHERE s.id = NEW.store_id;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION sale_order_stamp() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER sale_order_stamp BEFORE INSERT ON sale_order
  FOR EACH ROW EXECUTE FUNCTION sale_order_stamp();
--> statement-breakpoint

-- La moneda queda fija con la primera venta: un pedido de una clienta sin anular, o anulado con
-- dinero todavía en esa moneda (un pago confirmado o por confirmar, o un link sin vencer). Los de
-- prueba no cuentan. Cambiarla mezclaría dos monedas en reportes y caja. La aplicación lo dice
-- antes con sus palabras; esto lo cuida en la base.
CREATE FUNCTION store_currency_locked() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.currency IS DISTINCT FROM OLD.currency AND EXISTS (
    SELECT 1 FROM sale_order o
    WHERE o.store_id = OLD.id AND NOT o.test AND (
      o.state <> 'anulado'
      OR o.link_expires_at > now()
      OR EXISTS (
        SELECT 1 FROM order_payment p WHERE p.order_id = o.id AND p.status <> 'no_coincide'
      )
    )
  ) THEN
    RAISE EXCEPTION 'la moneda de una tienda con ventas no se cambia' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION store_currency_locked() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER store_currency_locked BEFORE UPDATE OF currency ON store
  FOR EACH ROW EXECUTE FUNCTION store_currency_locked();
