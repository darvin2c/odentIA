# 0257 · Cada dominio, la misma regla: api., account., admin.

Fecha: 2026-12-05 · Estado: aceptada · Completa los ADR 0201 (la cuenta conoce las apps), 0203
(gestorIA aparte) y 0215 (el pase entre dominios).

## Problema

En `gestoria24.com`, `api.` era la cuenta (la API de las clínicas, que ahí solo responde su
entrada) y el servidor de gestorIA vivía en `servidor.`. En un dominio de clínicas `api.` es la API
de la app. El mismo nombre significaba dos cosas, y Meta (webhooks y retorno de OAuth), los cobros,
la app, la vitrina y la app del repartidor apuntaban a un nombre que no era el de su servidor.

## Decisión y motivo

En cada dominio de producto los nombres significan lo mismo:

- `api.<dominio>`: el servidor de esa app.
- `account.<dominio>`: la cuenta compartida (entrar, crear la cuenta, el token firmado).
- `admin.<dominio>`: la administración, una sola (más adelante; hoy `admin.odentia32.com`).

En este paso solo gestoria24.com cambia: `account.gestoria24.com` es la cuenta (la API de las
clínicas, con su entrada de gestorIA) y `api.gestoria24.com` el servidor de gestorIA. El nombre del
host de la cuenta lo dice cada app (`ACCOUNT_APP_INFO[app].accountHost`), no una cadena armada en
cada lugar; es también el emisor (`iss`) del token firmado. Las clínicas siguen con `api.<dominio>`
(su API es la cuenta de su dominio) hasta que se decida moverlas.

La cookie de la sesión de gestorIA es del dominio (`.gestoria24.com`), no de un host, así que
cambiar el host de la cuenta no cierra ninguna sesión. La API de las clínicas responde igual en
cualquier host del dominio de gestorIA: durante el cambio sirven `api.` y `account.`.

`servidor.gestoria24.com` queda de alias del servidor de gestorIA mientras haya apps de reparto
instaladas, avisos de pago con su dirección vieja y la administración apuntando a él. Es temporal:
se quita cuando ya no llegue nada por ahí. Mientras, gestorIA acepta como emisor del token
`account.` y `api.` del mismo dominio (el token dura 15 minutos); el de `api.` se quita después.

## Alternativas descartadas

- Dejar `api.` como cuenta y `servidor.` como servidor: dos significados para `api.` y cada app
  nueva tendría que recordar cuál es cuál.
- Mover ya la cuenta a su propio servicio: es otra entrega; aquí solo cambia el nombre.

## Consecuencias

- Una persona que ve `api.<dominio>` sabe que es el servidor de esa app, en cualquier app.
- Mientras `api.gestoria24.com/api/auth/*` siga llegando de las apps de reparto instaladas, el
  túnel lo manda a la cuenta con una regla por ruta, y la cuenta acepta ese origen. Cuando no
  queden, se quitan la regla, el origen y el emisor viejo.
- Revisar si las clínicas se mueven a `account.` y si la cuenta sale a su propio servicio.

## Referencias

- `packages/auth/src/apps.ts` (`accountHost`), `apps/api/src/index.ts` (`accountURLOn`),
  `gestoria/apps/api/src/account.ts` (`acceptedIssuers`), `docs/deployment.md`.
