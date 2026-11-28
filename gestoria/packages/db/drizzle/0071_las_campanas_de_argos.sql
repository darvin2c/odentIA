-- El carrito reemplaza al recordatorio de pago y recuperar y despertar al «invitar a volver»: lo
-- que la tienda apagó de esos dos queda en pausa en sus campañas.
INSERT INTO argos_action_setting (store_id, action, mode, updated_by, updated_at)
  SELECT a.store_id, x.action, 'pausa', a.updated_by, now()
  FROM store_agent a
  CROSS JOIN LATERAL (VALUES ('carrito', a.follow_payment), ('recuperar', a.follow_return), ('despertar', a.follow_return)) AS x(action, follow)
  WHERE x.follow = false
ON CONFLICT (store_id, action) DO NOTHING;
