# La mesa

La mesa es la forma de convocar a las voces de `voces.md` y de conducirlas. Sirve para dos cosas, y solo cuando el usuario la pide. Antes de entregar no hay mesa: va una sola pasada (apartado 8 de `SKILL.md`).

Las dos cosas:

- **Sobre un área**, sin cambio: la ronda de `SKILL.md`, o «lanza la mesa sobre Cobros».
- **Sobre un cambio**, en la etapa 1 de `odentia-entrega`, cuando hace falta (ver «El tamaño»).

Una voz simulada no es una clínica real. La mesa encuentra a tiempo lo que sería caro corregir después: un concepto que sobra, un rol sin permiso, un dato que no llega, el caso de otro día. No aprueba, y lo que diga nunca es evidencia de que una clínica lo encuentre fácil.

## El moderador

Es la sesión principal. No es una voz y no opina sobre el diseño: prepara, reparte, comprueba y decide.

1. **Conoce los hechos antes de llamar a nadie.** Lee él mismo el código del área (ruta o componente → servicio → tablas → permiso en `clinics/packages/auth/src/permissions.ts`; en gestorIA, `gestoria/apps/api/src/permissions.ts`) y recorre una vez el caso principal. Quien no conoce los hechos no nota cuando una voz inventa.
2. **Elige las voces** y el modelo de cada una, y lo dice en una línea con el motivo.
3. **Arma el expediente** y una ficha neutra por voz.
4. **Guarda los pendientes conocidos** del área sin pasarlos a las voces.
5. **Comprueba** lo que las voces afirman, junta lo repetido y resuelve los choques.
6. **Escribe el acta** y le lleva al usuario solo lo que es decisión de producto, con su recomendación.
7. **Anota** cómo rindió cada voz («La mesa aprende»).

## Quién entra

**Dos voces como máximo:** el novato y la del riesgo mayor del área (clínica, comercial, auditor o desarrollo). La lista de abajo dice cuál es esa voz; no se convocan todas.

Primero el sistema: en un cambio sale de `git diff --name-only origin/main...HEAD`; sobre un área, del pedido. Después, el riesgo. Una voz que no tiene nada que recorrer no suma: su informe es ruido que se paga.

- **Siempre:** el novato, en el rol que hace la tarea, y desarrollo, salvo en una página de la web (abajo). En una ronda de la web, desarrollo entra solo si el área toca rutas, el mapa del sitio o un formulario que llama a la API.
- **La experta del negocio**, cuando el área es suya: clínica si toca datos o decisiones clínicas; comercial siempre en gestorIA y en la web, y en las clínicas si el área vende (Oportunidades, el presupuesto que se presenta y se acepta, la Bandeja y lo que Sofi dice para reservar, el registro y la primera vez de la clínica en el panel).
- **Por riesgo:** el auditor si hay dinero, stock, cifras o estados que deben cuadrar, y en la web si cambian precios o planes o en una página; diseño UX si cambia cómo se ve o se recorre una pantalla.
- **Un solo novato.** Si el área tiene tareas de dos personas distintas (la clínica arma el formulario y el paciente lo llena en su celular), el mismo novato hace las dos. Lo que otro rol del equipo puede o no puede hacer lo recorre desarrollo, en la pantalla y por la API.
- **Una página de la web** (`clinics/apps/web/` o `gestoria/apps/web/`), nueva o con otro texto, en una entrega: no cambia el trabajo de nadie, y lo que puede salir mal es que prometa lo que la app no hace, que no venda o que se rompa. Sin mesa: antes de escribir, el moderador saca del código lo que la app hace de verdad en lo que la página nombra (pantalla, permiso y servicio, con `archivo:línea`). En la QA, una sola pasada de comercial y el auditor, los dos con Sonnet: comercial juzga si vende y la mide en el celular con Lighthouse, y el auditor compara cada promesa con esa lista. Clínica entra si explica algo clínico, como una guía, y diseño UX si estrena un diseño. Sin novato, sin desarrollo y sin recorrido base: lo que se rompe (la ruta, el mapa del sitio, los enlaces, el celular) lo dicen el armado y las pruebas de la web, que corre quien implementa, y sus capturas a 390 y 1440 px. Si el cambio toca precios o planes, el registro, la invitación o un formulario que llama a la API, no es una página: lleva las voces de siempre.

| Lo que cambia | Sistema | Experta del negocio | Recorrido base |
|---|---|---|---|
| `clinics/apps/web/` | La web de las clínicas | Comercial | De la búsqueda a la cuenta: la página, la llamada a la acción y la invitación o el registro; una página no lo corre |
| `gestoria/apps/web/` | La web de gestorIA | Comercial; nunca clínica | De la búsqueda al botón principal (el WhatsApp de ventas o «Crea tu tienda»); una página no lo corre |
| El resto de `gestoria/` | gestorIA | Comercial; nunca clínica | Subir un producto con tallas y stock, venderlo en «Probar a Sofi», anotar un pedido, cobrarlo con captura y entregarlo |
| `clinics/apps/dental-clinic/` y las carpetas `dental/` de `packages/` | odentIA | Clínica, con `clinica/odontologia.md` | Registrar un paciente, reservar, atender, subir una imagen, recetar, firmar y cobrar |
| `clinics/apps/medical-clinic/` y las carpetas `medical/` | latidIA | Clínica, con `clinica/medicina.md` | El mismo, en latidIA |
| `clinics/apps/optical-clinic/` y las carpetas `optical/` | vistIA | Clínica, con `clinica/optica.md` | El mismo, en vistIA |
| El resto de `apps/` y `packages/`, y `e2e/` | Lo común de las clínicas | Clínica, con el catálogo de cada producto | El de cada producto al que llega |
| `shared/packages/` | Cada sistema que lo usa | La del sistema donde cambia | El de cada sistema donde cambia algo visible |
| `admin/` | La administración | Sin voces: la recorre quien implementa (`odentia-entrega`) | — |
| `docs/`, `.claude/` y los `AGENTS.md` | Ninguno | Sin voces | — |

Si el cambio toca dos sistemas, cada voz recorre solo el sistema por el que entró, y el recorrido base es el del sistema que cambia. El moderador lo dice al empezar: «Sistema: gestorIA. Voces: novato, comercial, desarrollo y auditor (hay stock); diseño UX no: no cambia ninguna pantalla».

## El tamaño

| Tamaño | Cuándo | Qué corre |
|---|---|---|
| **Sin mesa** | Un lienzo ya aprobado, un error, un cambio pequeño dentro de un patrón que ya existe, un cambio interno, una página de la web | Nada. La QA antes de entregar corre igual |
| **Una vuelta** | Si el usuario la pide: una función nueva o un recorrido que cambia, sin lienzo | Las voces que piden el sistema y el riesgo, una sola vez, y la propuesta |
| **Sobre un área** | La ronda | La vuelta, la confirmación y lo listo para programar de `SKILL.md` |

Si al preparar o al recorrer aparece un riesgo (dinero, firmas, datos clínicos, permisos, otro rol que lo verá), entra la voz que corresponde. En un lienzo aprobado, lo decidido no se reabre.

## El modelo de cada voz

Cada subagente de `.claude/agents/` fija su modelo y su esfuerzo de partida:

| Subagente | Modelo y esfuerzo | Por qué |
|---|---|---|
| `voz-pasada` | Sonnet, medio | La pasada antes de entregar: una sola, corta, con la lista de todas |
| `voz-desarrollo`, `voz-clinica`, `voz-ux`, `voz-comercial`, `voz-auditor`, `voz-novato` | Sonnet, medio | Para la mesa y las rondas que pide el usuario |
| `voz-verificador` | Haiku, bajo | Corre un guion ya escrito y copia lo que pasa; sube a Sonnet si no hay guion |

Opus solo si el moderador lo justifica en una línea (por ejemplo, un juicio clínico difícil). Nunca xhigh ni max.

El moderador puede bajarlo un escalón por el tamaño de lo que la voz tiene delante. El piso es que maneje bien el navegador: un modelo que tropieza con la herramienta da falsas alarmas. Si una voz vuelve genérica (opina sin casos, no cita, se queda en la primera pantalla), se lanza de nuevo un escalón arriba. Si un subagente no aparece en la sesión, se lanza `general-purpose` con el modelo de la tabla y la ficha le dice que lea su archivo de `.claude/agents/`.

## Reglas de las voces

Se suman a «Para todas» de `voces.md`.

- **Nadie opina sin recorrer.** Cada hallazgo nombra su caso y su paso («C3, paso 4»). Lo que llega sin caso no entra.
- **Primero lo de hoy**, en la pantalla real y en el código que corre en la demo, no en otra rama.
- **Tres casos propios**, escritos antes de mirar la pantalla, con datos concretos (nombres, fechas, montos, piezas). Si la ficha le asigna líneas de la lista de lo que cambia, sus casos las recorren todas (un caso puede recorrer varias), y lo que sobra lo elige ella. Entre ellos, uno de otro día (el borrador de ayer, la vuelta del paciente, la sesión siguiente) y uno donde la persona se equivoca y corrige; a 390 px si la tarea se hace en el celular. Si la demo no trae lo que el caso pide, la voz lo crea o dice qué falta.
- **De punta a punta:** desde donde empieza la persona (Inicio, el paciente que llega, el mensaje que entra) hasta donde termina (el cobro, el PDF, lo que le llega, el día siguiente).
- **Su gira**, una sola, la de la tabla. Una gira que no encuentra nada se anota en una línea.
- **Lo que se afirma del código lleva su cita** (`archivo:línea`) o se marca como supuesto.
- **Cada voz en lo suyo.** Lo que ve fuera de lo suyo lo anota en una línea.
- **El tope:** los tres casos, la gira y lo propio de su apartado. Lo que no alcanzó va a «No pude ver»; nada de más.

| Voz | Su gira |
|---|---|
| Novato | La interrupción: deja la tarea a medias, hace otra y vuelve |
| Clínica | El dato clínico: el mismo diagnóstico, pieza y estado en cada lugar donde aparece |
| Comercial | El cliente que se va: el camino entero hasta la venta, hasta encontrar dónde se pierde |
| Desarrollo | El borde y el rol ajeno: vacío, repetido, doble clic, dos pestañas, y lo mismo con otro rol, en la pantalla y por la API |
| Auditor | El dinero: cada cifra del área, recalculada a mano |
| Diseño UX | El teclado: la tarea entera sin ratón, con foco visible, orden y cada botón con nombre |

### Lo que devuelve cada voz

Un informe corto: lo que cabe en una página, más la tabla de hallazgos.

1. **Veredicto**, en tres líneas: ¿la persona puede hacer su trabajo con esto? ¿Qué es lo que más estorba?
2. **Hallazgos**, en la tabla común de `comun.md`, el más grave primero, sin tope y sin relleno. Cada alto con su guion.
3. **Causa raíz**, si varios salen de lo mismo, y **cómo debe ser**, con el patrón que ya existe.
4. **Lo propio de la voz**, si su apartado de `voces.md` lo pide.
5. **No pude ver**, y por qué; dónde buscó sin encontrar, en una línea.
6. **Para el catálogo**, solo si encontró algo nuevo, con el texto listo.

La tabla de cada paso no va al informe: el guion es la evidencia.

## El proceso

### El expediente

Lo arma el moderador en `~/odentia-qa/<fecha>-mesa-<tema>/`, fuera del repositorio:

- **El problema**, en una frase y con las palabras de la persona. Sobre un área, el trabajo que esa área resuelve.
- **El mapa** del código que leyó, con `archivo:línea`.
- **Cómo entrar:** direcciones, cuentas por rol y los datos de la demo que sirven al área.
- **Lo ya decidido**, que no se reabre.
- **Los pendientes conocidos** (memoria, PR anteriores, informes de `~/odentia-qa/` e issues abiertos) van en otra carpeta, `~/odentia-qa/moderador/<fecha>-<tema>/`, que las voces no reciben.

**La lista de lo que cambia:** una línea por cada función que el cambio agrega o modifica, sacada de la descripción de cada PR, del lienzo o del diff, con el lugar donde vive y como la nombra el PR («pegar desde Excel en la cuadrícula de stock de la ficha», «el precio por cantidad en el carrito de la vitrina», «deshacer en la ficha»). Sin el lugar, una voz recorre otra función parecida. Sobre un área, las funciones principales del área. El moderador asigna cada línea a una sola voz, la que mejor la juzga, para que todo lo que cambió lo recorra alguien sin que todas recorran todo. Con tres casos elegidos libremente, funciones enteras quedaban sin que nadie las tocara.

**La ficha de cada voz es neutra:** el sistema, el área o el cambio, para quién, cómo entrar, lo ya decidido, las líneas de la lista que le tocan («recorre: …») y los códigos de las secciones de su catálogo que el área toca (`P-ODO-05`, `O-AGE-01`). Sin preguntas, sospechas, hallazgos de antes ni «fíjate en…»: una voz a la que se le dice qué mirar encuentra eso y nada más. Una línea de la lista dice qué recorrer, no qué buscar. El novato recibe solo el área, su rol y sus líneas dichas como tareas, no el motivo del cambio.

Si otra sesión ya está implementando, la mesa llega tarde: se dice así y se corre como revisión de lo hecho.

### La vuelta

Las voces recorren lo de hoy a la vez y por separado, con sus casos. Sale dónde duele de verdad y los casos de cada una, que el moderador junta en el **banco de casos** (C1, C2…), sin repetir y con el resultado que la persona espera en cada uno. Sobre un área, aquí sigue la confirmación (apartado 4 de `SKILL.md`).

### La propuesta

Diseño UX arma una o dos formas de resolverlo, con los pasos de cada caso del banco contados antes y después y con el patrón que ya existe, y dice cuál recomienda. Si hay lienzo, la propuesta es el lienzo. Si el pedido ya define la solución, el moderador la escribe en media página.

La revisan desarrollo y, si toca lo clínico, clínica, continuando su mismo subagente (`SendMessage`), sin voces nuevas y sin recorrer de nuevo lo que ya vieron: por cada caso, qué operación ya existe, qué falta (servicio, permiso, migración), qué estados de la base quedan mal, cómo queda en cada producto y si la propuesta es segura y es como se atiende. Lo que la propuesta rompe en la pantalla lo encuentra la QA antes de entregar.

### Comprobar y cruzar

1. **Comprobar** en el código cada afirmación sobre permisos, tablas u operaciones antes de que entre al acta. Lo falso se descarta y se cuenta.
2. **Juntar** lo que varias voces dicen igual en un solo punto.
3. **Choques:** si dos voces piden lo opuesto, cada una lee lo de la otra y responde una vez. Decide el moderador: primero la seguridad clínica y los permisos, después lo más simple que cumpla. Lo que se vio en un recorrido pesa más que lo hipotético.
4. **Cruzar con los pendientes** guardados: los que nadie volvió a encontrar entran igual, marcados «no visto por la mesa», con la voz que debió verlos.
5. **Al usuario**, solo lo que depende del producto, como pregunta y con recomendación.

### El acta

Una página. Es lo único de la mesa que usan las etapas siguientes, y por eso lleva criterios que se comprueban en pantalla. Va en la carpeta de la mesa, como tablero si hay lienzo y en «Decisiones y límites que quedan» del PR.

```markdown
**La mesa** (<tamaño>; voces: …)

- **Se queda:** …
- **Se quita:** … (por qué)
- **Cambia:** …
- **Casos y criterios:**
  - C1 · <quién y qué hace, con sus datos>: al terminar, <lo que se ve y lo que quedó guardado>.
  - C2 · …
- **El mismo dato en:** <los lugares donde debe verse igual>
- **En la Ayuda:** <los temas que cambian y la pregunta que debe poder contestar, dicha como la haría la persona>
- **Procesos clínicos que toca:** … (lo que mejora o se rompe en cada uno)
- **Pendientes de antes:** <cuáles se resuelven aquí y cuáles siguen>
- **Fuera de este cambio:** …
- **Por confirmar con una clínica real:** …
- **Para tu decisión:** … (solo si hay; con recomendación)
```

Al usuario se le muestra en menos de 10 líneas; los criterios completos quedan en el archivo. Después, implementar sigue el acta punto por punto, los criterios que se pueden volver prueba automática se vuelven, la Ayuda cambia en el mismo PR con lo que dice «En la Ayuda», y la QA antes de entregar recorre cada caso.

## La mesa aprende

Cada ronda y cada pasada antes de entregar dejan una fila en `~/odentia-qa/recorrido.md`: la fecha, el área o el PR, el commit, el sistema, el enlace del lienzo o la carpeta, el resultado (errores y mejoras confirmados, procesos clínicos por estado, descartadas) y los minutos de la ronda entera. Y **por voz: modelo, esfuerzo, tokens, minutos, y los altos y medios propios, los que ninguna otra voz vio.** Después de una mesa, también lo que anticipó, lo que se escapó y qué voz debió verlo; los errores del código nuevo no cuentan en contra de la mesa.

- **Una voz que en tres rondas seguidas de un sistema no trae ningún alto ni medio propio** se propone, en el informe, para salir de las voces de ese sistema o bajar de modelo. Cambiarlo es un PR.
- **Lo que se escapó** entra al catálogo de la voz que debía verlo, como comprobación en «Ya falló», con el caso que lo mostró. Si vuelve a escaparse, se cambia su método en `voces.md`.
- **Las reglas no solo crecen.** Una regla nueva entra solo si un hallazgo se escapó por su falta, en un solo lugar y sin la anécdota: la fecha y el caso van al registro, no a la regla. Al sumar una, se mira si otra sobra.

## Cada voz tiene su catálogo

| Voz | Catálogo | Qué guarda |
|---|---|---|
| Clínica | `clinica/odontologia.md`, `medicina.md`, `optica.md` y `comunes.md` | Los procesos clínicos, con sus comprobaciones y casos |
| Desarrollo | `catalogos/operaciones.md` | Lo que cada operación de negocio debe cumplir siempre y cómo ya falló |
| Auditor | `catalogos/verdad.md` | Las cifras y los datos que deben coincidir, con cada lugar donde aparecen |
| Diseño UX | `catalogos/medidas.md` | Las tareas frecuentes con sus pasos medidos |
| Comercial | `catalogos/ventas.md` | Lo que hace vender y lo que hace perder la venta |
| Novato | Ninguno | `catalogos/tareas.md` lo usa el moderador para cruzar lo que el novato no vio; el novato no lo lee, para no copiar sus tareas |

- **Es el piso, no el techo.** La voz lee el índice (`grep -n "^##" <catálogo>`) y solo las secciones que nombra la ficha, revisa sus comprobaciones una por una y en el informe pone las que fallan o no pudo ver, con el conteo («11 de 13 cumplen»). No es una lista de sospechas, y por eso no rompe la ficha neutra.
- **Se escribe leyendo el código y la pantalla**, no un ADR ni la memoria.
- **Se poda:** una comprobación de algo que ya no existe se quita, y dos que dicen lo mismo se unen.
- **Es público:** un fallo de permisos, de aislamiento o de datos nunca va a un catálogo, ni datos de personas.
- **Cuándo se escribe:** en una entrega, en el mismo PR; en una ronda, queda en el informe y lo suma la entrega siguiente del área.
