# Diccionario: la tienda y el acuerdo con la administración

Los valores guardados que pasan a inglés. El SQL que los cambia en la base está en `tienda.sql`.

## account_copy.state
| Antes | Ahora |
| --- | --- |
| activa | active |
| bloqueada | blocked |
| cerrada | closed |

## store.failed_trip
| Antes | Ahora |
| --- | --- |
| primera_tienda | first_store |
| clienta | customer |
| tienda | store |

## store_event.action
| Antes | Ahora |
| --- | --- |
| tienda.creada | store.created |
| invitacion.creada / anulada / aceptada / enviada | invitation.created / canceled / accepted / sent |
| equipo.rol / equipo.quitado | team.role / team.removed |
| cuenta.cerrada | account.closed |
| configuracion.pago / entrega / sofi / tienda / marca / whatsapp | settings.payment / delivery / sofi / store / brand / whatsapp |
| catalogo.producto / hoja / plantilla / carga | catalog.product / sheet / template / bulk_load |
| soporte.pedido / aceptado / rechazado / quitado / entro / salio | support.requested / accepted / rejected / removed / entered / left |
| repartidor.agregado / cambiado / quitado | courier.added / changed / removed |

## store_support_access.state
| Antes | Ahora |
| --- | --- |
| pedido | requested |
| aceptado | accepted |
| rechazado | rejected |
| quitado | removed |

## store_setup.skipped (los pasos de «Primeros pasos»)
| Antes | Ahora |
| --- | --- |
| datos | details |
| catalogo | catalog |
| pagos | payments |
| entregas | deliveries |
| chats | chats |
| sofi | sofi |
| equipo | team |

## push_choice.kinds (los avisos al celular)
| Antes | Ahora |
| --- | --- |
| pagos | payments |
| chats | chats |
| no_entregado | undelivered |
| sofi_pedido | sofi_order |
| dinero | money |
| preguntas | questions |

Los temas del servicio de push y las etiquetas de la notificación siguen el nombre nuevo (`undelivered-…`, `questions:<tienda>`).

## El acuerdo (`@odentia/contract`, `contract_outbox.type`)
| Antes | Ahora |
| --- | --- |
| aviso `cuenta.abierta` | `account.opened` |
| aviso `uso.contado` | `usage.counted` |
| aviso `soporte.pedido` | `support.requested` |
| aviso `pago.comprobante` | `payment.receipt` |
| aviso `equipo.cambiado` | `team.changed` |
| `USAGE_OUTCOMES` atendida / pedido | attended / order |
| `USAGE_KINDS` conversacion / ia_fotos | conversation / photo_ai |
| `SUPPORT_KINDS` pregunta / problema / cobro | question / problem / billing |
| estado de la cuenta prueba / activa / gracia / restringida / pausada / cancelada / sin_suscripcion | trial / active / grace / restricted / paused / canceled / no_subscription |

La clave de «no avisar dos veces» de la bandeja pasa de `uso:<conversación>:<inicio>:<resultado>` a `usage:…:attended|order`, y de `ia_fotos:<id>` a `photo_ai:<id>`.

## Lo que pide la administración (`adminRequest`, `contract_request_receipt`)
| Antes | Ahora |
| --- | --- |
| cuenta.abrir | account.open |
| soporte.entrar | support.enter |
| equipo.quitar | team.remove |
| resultado hecho / fallo | done / failed |

## Compatibilidad (un despliegue)
- Quien recibe acepta los nombres de antes y los pasa al inglés: `appEvent` y `accountState` (`shared/packages/contract/src/messages.ts`, `normalizeLegacyAppEvent` / `normalizeLegacyAccountState`). Quien envía manda solo inglés.
- Avisos al celular: `normalizePushKinds` (`gestoria/apps/api/src/notices.ts`) lee lo guardado y lo que mande una pantalla abierta antes de actualizar.
- La Ayuda compartida sigue mandando `pregunta` / `problema` a `/help/requests`; la API los acepta y los manda al acuerdo como `question` / `problem`.
- Pedidos de la administración: la app (`adminRequest`) acepta los tipos de antes, y la administración (`adminRequestResult`) acepta `hecho` / `fallo`. gestorIA contesta `done` / `failed`; lo ya guardado en `contract_request_receipt` se lee igual.
- Sin cambios: la ruta `/acuerdo/pedidos`, la tabla `admin.app_contract_request` de la administración (su `type` y `status` siguen en español, son suyos; se traducen al enviar y al recibir), y los estados y tipos de caso propios de la administración (en español, son suyos; al contestar el estado de una cuenta los traduce).
