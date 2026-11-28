-- Reglas de 0088: una persona cierra el tema con lo que se resolvió (la regla de 0083 ya exige que
-- quede a su nombre y ahora; la restrictiva de Sofi sigue: Sofi no cierra temas).
GRANT UPDATE (resolution) ON TABLE conversation_topic TO gestoria_app;
