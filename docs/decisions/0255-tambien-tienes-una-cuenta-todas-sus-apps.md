# 0255 · «También tienes»: cada app muestra lo suyo primero y, aparte, lo de las otras

Fecha: 2026-12-03 · Estado: aceptada · Lienzo «Una administración, una puerta en cada app»
(tableros 5 y 6, aprobado el 2026-12-03) · Amplía ADR 0217 y 0218

## Problema

La cuenta es una sola para todo el grupo (ADR 0201), pero se veía en un solo sentido: «Elige tu
clínica» mostraba las tiendas de gestorIA (ADR 0217), y «Elige tu tienda» no mostraba nada de las
clínicas. En el dominio de gestorIA la cuenta solo respondía lo de la persona (ADR 0218). Que cada
sistema tenga su base (clínicas, gestorIA, la administración, la cuenta) aísla sus datos; no
impide saber en qué lugares está una persona, que es de la cuenta. Además, «Elige tu clínica»
mezclaba en una lista las clínicas de odentIA, latidIA y vistIA, y `admin.gestoria24.com` caía
en la vitrina («No encontramos esta tienda»).

## Decisión y motivo

- **Cada app pone lo suyo primero y lo de las otras en «También tienes»** (`AlsoHave` de
  `ui-patterns`): una fila por app con su marca. Con un solo lugar, la fila es ese lugar («Abrir
  en latidIA ↗»); con varios, dice cuántos y se abre ahí mismo; con más de cinco, lleva a ver
  todo en su app. El selector de arriba sigue el mismo orden: «Tus …» y «También tienes», con un
  submenú por app. Sin nada en otras apps, el bloque no aparece.
- **La cuenta dice las clínicas de la persona en el dominio de gestorIA** (`GET
  /api/account/clinics`, solo ahí y con su sesión): el nombre, la app, el rol y la dirección,
  que la API arma con el pase de ADR 0215 hacia el dominio del producto. gestorIA no guarda nada
  de las clínicas, y lo de la clínica (salir, cobros, avisos) se hace allá.
- **Con algo en otra app no se entra ni se crea solo**: la persona elige. Si la cuenta no
  responde, el bloque no aparece y entrar a lo de la app sigue igual.
- **`admin.gestoria24.com` es una puerta más a la administración**, como `admin.latidia72.com`:
  la vitrina la manda con el pase a `admin.odentia32.com`. La entrada se llama «Administración»
  en las cuatro apps.

## Alternativas descartadas

- **Agrupar todo por app al mismo nivel:** la pantalla deja de ser de la app donde está la
  persona, y lo que vino a hacer queda entre lo de otras apps.
- **Que gestorIA arme las direcciones de las clínicas:** tendría que conocer los dominios de cada
  producto; la cuenta ya los sabe.
- **Un dominio propio para la administración:** cambio mayor; queda fuera del lienzo.

## Consecuencias

- **Beneficio:** quien usa clínicas y tiendas pasa de una a otra desde cualquier app, sin clave, y
  cada pantalla sigue siendo de su app.
- **Sacrificio:** «Elige tu tienda» espera a la cuenta antes de entrar sola a la única tienda.
  Las invitaciones a una clínica no se ven desde gestorIA: se aceptan en el panel.
- **Cuándo revisarlo:** si la administración se muda a un dominio del grupo, o si una cuarta app
  que es otro sistema necesita sus lugares aquí.

## Referencias

`shared/packages/ui-patterns/src/also-have.tsx`, `place-switcher.tsx`;
`apps/api/src/routes/account.ts` (`clinicHref`), `apps/api/src/app.ts` (`externalClinicHref`);
`apps/panel/src/routes/_app/index.tsx`; `gestoria/apps/app/src/lib/elsewhere.ts`, `stores.tsx`;
`gestoria/apps/storefront/src/middleware.ts` (`adminDoorOf`). ADR 0091, 0201, 0215, 0217 y 0218.
