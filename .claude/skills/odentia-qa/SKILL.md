---
name: odentia-qa
description: Recorrer como QA las clínicas (odentIA, latidIA y vistIA), gestorIA y la web, en un navegador real y con las voces que cada sistema pide (novato, clínica, comercial, desarrollo, auditor y diseño UX), para encontrar errores y mejoras que las pruebas no ven, supervisar cada proceso clínico contra su catálogo, juzgar si lo que se vende vende, confirmarlos y dejarlos listos para corregir. Usar para una ronda periódica o cuando pidan «haz QA», «revisa esta pantalla buscando problemas», «revisa la atención como un odontólogo», «revisa el examen de la vista», «revisa la web», «revisa cómo vende Sofi en gestorIA», «¿esto sirve para atender?», «navega por la app a ver qué falla» o «lanza la mesa sobre…» un área, aunque no haya un cambio nuevo. También la llama odentia-entrega antes de pedir el sí, y sus voces son la mesa de odentia-entrega. No usar sola para probar un cambio propio (eso lo hace odentia-entrega, que la llama), ni para medir la calidad de Sofi, Clío o Argos, ni para la administración (admin/apps/web), que no lleva voces.
---

# QA de las clínicas, gestorIA y la web

Una ronda recorre un área en la app, encuentra, confirma y deja listo para programar: por cada cosa que hay que corregir, la propuesta revisada, sus casos con criterio y, si cambia una pantalla, el lienzo. No corrige: cada arreglo va después por `odentia-entrega`, porque un QA que corrige de paso mezcla cambios y deja de mirar. Las rutas parten de la raíz del repositorio.

- **Ronda:** la pide el usuario o es la periódica. Un área, en local. Apartados 1 a 7.
- **Antes de entregar:** la llama `odentia-entrega` con el cambio hecho. Sobre la rama, en local. Apartado 8.
- **Varios PR de una sesión:** se juntan en uno y la QA corre una sola vez ahí. Apartado 9.

Quién entra, el moderador y el proceso están en `references/mesa.md`; el método de cada voz, en `references/voces.md`. Cada voz es su subagente en `.claude/agents/` (`voz-novato`, `voz-clinica`, `voz-comercial`, `voz-desarrollo`, `voz-auditor`, `voz-ux` y `voz-verificador`), con su modelo fijado ahí.

**Liviana a propósito.** Pocas voces, una sola pasada y cada voz con un solo trabajo. Cuando cada voz hacía la QA entera por su cuenta, se pisaban entre ellas y dejaban informes que nadie alcanzaba a leer enteros.

## Reglas de toda ronda

- **La ronda no pregunta.** Si falta un acceso, usa la alternativa de esta skill (local) y lo anota. Solo se frena ante lo que esta skill prohíbe.
- **Al usuario solo se le pregunta lo que es de producto** (quitar, agregar o cambiar algo que funciona), una vez, con la opción recomendada y su motivo. Lo que es un error se corrige sin preguntar; se dice en qué orden. Lo que espera otra cosa se dice como lo que es, sin pregunta.
- **Local por defecto.** Producción, solo si el usuario la pide y dentro de una demo creada para la ronda desde la administración (ADR 0096: marcada «Demo», sin cobro, con `QA` y la fecha en el nombre), nunca en una clínica real ni en las cuentas del usuario. Se anota en `~/odentia-qa/demos.md` y se borra al cerrar. La web pública se lee en producción y sus formularios se envían solo en local. gestorIA corre solo en local.
- **Ningún mensaje sale.** Los canales quedan apagados (claves falsas, nada conectado) y ninguna voz conecta, edita ni prueba un canal. Todo teléfono que crea la ronda es del tramo de ficción `+44 7700 900800` a `+44 7700 900999`, que las semillas no usan; todo correo es `@example.com`; los nombres llevan `QA`.
- **El modelo es el real.** Su costo no pesa. Lo que responden Sofi, Clío, Argos o la Ayuda se mira como parte de la pantalla; su calidad la mide su auditoría.
- **El repositorio es público y la ronda no publica nada.** Todo va al informe privado. Un issue se crea solo con el sí del usuario, y nunca para un fallo de permisos, de aislamiento o de datos.
- **Una voz simulada no prueba que algo sea fácil.** Lo que depende de una clínica real va como supuesto. Lo que se reproduce en pantalla, pasa.
- **Ninguna decisión esconde un problema.** Si algo está mal, se informa con su gravedad real aunque un ADR, un `AGENTS.md` o la demo digan que es a propósito: cita la decisión, dice por qué falla en uso y cómo debería hacerse, con la fuente.

## 1. Elegir el área

Una ronda, un área: una pantalla o un recorrido. Ir a fondo en poco encuentra más que pasar por todo. Si no la pidieron, la que hace más tiempo no se recorre, según `~/odentia-qa/recorrido.md`. El sistema del área decide las voces («Quién entra», en `mesa.md`).

El mapa de pantallas: en las clínicas, los temas de `packages/services/src/help-guide.ts` y `packages/services/src/medical/help.ts`; en gestorIA, `gestoria/apps/web/src/`; en la web, `apps/web/src/pages/`.

Los archivos van fuera del repositorio, en `~/odentia-qa/<fecha>-<área>/`: `comun.md` (direcciones, cuentas, reglas de datos y la tabla de hallazgos), un informe por voz, `guiones/` y `capturas/`.

## 2. Preparar la demo

1. **Clínicas y web:** `bash .claude/skills/odentia-qa/tools/entorno.sh up <ronda> odentia web` en segundo plano y después `entorno.sh esperar <ronda>`, que devuelve direcciones y cuentas. Toma sus propios puertos y contenedores, siembra la demo y deja los envíos simulados; `entorno.sh down <ronda>` lo apaga. latidIA y vistIA se revisan por el código común.
   - **gestorIA**, sola: `entorno.sh up <ronda> gestoria` levanta el arnés de sus e2e con Calzados Rosa en un lugar propio, con Rosa (Dueño) y Lucía (Ventas) cada una en su dirección, y `esperar` da las direcciones y los ids de los productos, que la semilla genera en cada arranque. Sofi, la IA de fotos y la Ayuda responden ahí con el modelo de prueba: para Sofi con el modelo real (`GESTORIA_OPENAI_API_KEY` en `gestoria/infra/dev/.env`), los pasos de «Trabajo» de `gestoria/AGENTS.md`. `QA_REPO` apunta a la copia de la rama que se prueba.
   - **La web** se lee en producción (`odentia32.com`, `latidia72.com`); para enviar formularios, `entorno.sh up <ronda> web`.
2. **El modelo real:** en `infra/dev/.env`, `LLM_MODEL` no es `fake` y están las claves del modelo y del modelo de decisión (`docs/development.md`). Si no se puede, el informe lo dice arriba, y lo que contesten la Ayuda, Sofi, Clío o Argos no cuenta como hallazgo.
3. **Las barreras:** con la cuenta de propietario, el WhatsApp deshabilitado y ningún otro canal conectado. Si algo está conectado, la ronda no empieza.
4. **El commit:** se anota. En una ronda se lee el código de ese commit (`git show <commit>:<ruta>`); antes de entregar, el de la rama.

El aislamiento entre clínicas se prueba solo en local (contraseña `Demo1234`). Cada voz pide cerca de 1 GB libre, además de la demo: antes de lanzar se mira la memoria y nunca van más de cuatro a la vez.

## 3. Recorrer

El moderador es la sesión principal y conduce como dice `mesa.md`: lee el código del área, recorre una vez el caso principal, elige las voces, reparte entre ellas la lista de lo que cambia, arma `comun.md` y una ficha neutra por voz, y guarda los pendientes conocidos sin pasárselos.

Las voces entran a la vez, en segundo plano, cada una con su sesión del navegador y sus propios datos: crea su paciente, su cita o su pedido y no toca los ajenos. Lo que una voz ve cambiar por lo que hizo otra lo anota así, y se repite a solas antes de contarlo. Diseño UX entra al final, con los informes de las demás.

**Recorrido base.** Toda ronda y toda QA antes de entregar corren el recorrido base que la tabla de `mesa.md` da a su sistema, con su guion guardado, `~/odentia-qa/guiones/base-<sistema>.js`, en el verificador. Si el guion no existe o la pantalla cambió, desarrollo lo recorre y deja el guion nuevo. Una función principal que falla es un hallazgo alto aunque no sea del área.

### Navegar rápido y barato

Lo caro de navegar no son los clics: es leer la página entera y pensar después de cada uno. Cada voz usa `tools/qa.mjs` de esta skill: un Chromium sin interfaz por voz, abierto entre llamadas, con su sesión en `~/odentia-qa/perfiles/<voz>`. Necesita `pnpm install` en la raíz (usa el Playwright de `e2e/`). Sus órdenes están arriba del archivo.

- **Un guion, muchos pasos.** Cada `run` hace un tramo entero de la tarea y anota con `log` solo lo que la voz necesita para juzgar. Cada llamada ya devuelve los errores de consola y las respuestas de red de 400 o más.
- **Leer poco y a propósito.** `ver(selector)` da el árbol de accesibilidad de una parte, no de la página. La captura se toma donde se juzga cómo se ve y como evidencia de un hallazgo.
- **Ir directo a la pantalla** con `page.goto`, salvo el novato, diseño UX en sus tareas y comercial en el camino a la venta: su trabajo es recorrer cada paso como la persona.
- **Esperar lo que se espera ver** con `getByRole(…).waitFor()`, sin pausas fijas. Donde la pantalla reacciona a cada tecla, `pressSequentially`.
- **Entrar una vez:** la sesión queda en el perfil de la voz.
- **El guion queda** en `~/odentia-qa/<ronda>/guiones/<voz>/` y cada hallazgo nombra el suyo: confirmarlo es volver a correrlo. Empieza con `page.goto` a su pantalla, y lo que guarda o mueve algo va en un guion aparte del que solo mira.

Lo que `qa.mjs` no mide (accesibilidad, SEO y la velocidad de una página en el celular: LCP y CLS) lo da Lighthouse por consola, que abre su propio Chrome y lo cierra al terminar: `npx -y lighthouse@13.6.0 <url> --form-factor=mobile --only-categories=performance,accessibility,seo --output=json --output-path=<carpeta de la ronda>/lighthouse-<página>.json --quiet --chrome-flags=--headless=new`. No se usan los navegadores de los MCP: quedan abiertos por sesión y gastan memoria aunque nadie los use.

### Cada hallazgo

Una fila de la tabla común, que el moderador pone en `comun.md` y todas las voces usan igual, para juntarlas sin reescribir:

| # | Gravedad | Tipo | Qué le pasa a la persona | Pasos (cuenta, producto, ancho) | Esperaba / pasó | Causa (`archivo:línea`) | Guion · captura |
|---|---|---|---|---|---|---|---|

- **Gravedad:** alta (dinero, stock, datos clínicos, seguridad del paciente, permisos o perder trabajo), media (traba la tarea) o baja (molesta).
- **Tipo:** `error` (no hace lo que dice, muestra algo falso o se rompe) o `mejora` (funciona, pero cuesta).
- Si es de un proceso clínico, su código (`P-ODO-06`) y la comprobación que falla.
- Lo de permisos, aislamiento o datos que llegan a quien no debe va aparte y marcado.

## 4. Confirmar

Las voces se equivocan con seguridad, y una lista con falsas alarmas se deja de leer. Apenas llega un informe, se confirma lo suyo mientras las demás siguen:

1. **Los altos:** el verificador corre el guion de cada uno en una sesión limpia y el moderador mira la línea de código que cita. Lo que no se repite se descarta y se cuenta; lo que no se puede repetir en la demo queda «leído, sin reproducir».
2. **Los medios y bajos** que traen `archivo:línea` entran sin otro agente. Los que no la traen los mira el moderador; si son muchos, un solo `voz-desarrollo` los confirma todos juntos.
3. **Si es a propósito** (un `AGENTS.md` o un ADR): si sigue mal, se informa como «decisión a revisar: <ADR o regla>», con por qué falla y cómo debería hacerse, estudiado y citado si hace falta; si está bien, se descarta con el motivo. Si viene de la demo (`packages/services/src/demo-build.ts` y las semillas), es un error de la demo, con su causa.
4. Si el código es común, se mira en el otro producto. Se busca si ya hay un issue abierto.

Al final, el moderador cruza lo confirmado con los pendientes guardados: los que la ronda no volvió a encontrar se informan igual, marcados «no visto por la ronda».

## 5. Dejar listo para programar

Una ronda que deja solo la lista de problemas obliga a otra pasada antes de programar. Con lo confirmado, siguiendo `mesa.md`:

1. **Agrupar en entregas** por causa raíz: lo que sale de la misma causa se corrige junto, y cada entrega es un PR que se une solo. Entran los altos, los de seguridad, las causas raíz y las mejoras que valgan lo que cuestan; los medios y bajos sueltos van con su causa o a la lista. Se dice el orden y por qué.
2. **La propuesta** de cada entrega, en palabras de la persona. Si cambia una pantalla, la arma diseño UX con los pasos contados.
3. **La revisión de la propuesta:** desarrollo, y clínica si toca lo clínico, la revisan continuando su mismo subagente, sin voces nuevas («La propuesta», en `mesa.md`). Lo que resulte grande se separa en su propia entrega.
4. **El acta** de cada entrega, con el formato de `mesa.md`.
5. **El lienzo:** si la entrega cambia una pantalla o un recorrido, el antes (captura real) y el después, con `odentia-ux`. El usuario decide viendo la pantalla, no leyéndola.
6. **Las decisiones** de producto, todas juntas, cada una con su recomendación.

Con eso, `odentia-entrega` programa sin otra mesa. Si una entrega no quedó lista, se dice qué le falta.

## 6. Informar

**El lienzo de la ronda:** privado, un Artifact de tipo Design, sin compartirlo. Sus archivos van en `.tmp/qa-lienzo/` del repositorio (ignorado por git). Tableros, en este orden:

- **Resumen:** qué se recorrió, con qué roles y anchos, qué no se vio y cuántas alarmas se descartaron.
- **Listo para programar:** por entrega, el acta, el antes y el después de cada pantalla y las decisiones numeradas con su recomendación.
- **Procesos clínicos**, si entró clínica: el estado por proceso y el recorrido largo etapa por etapa, con lo que se perdió entre una y otra.
- **Causas raíz**, con el rediseño en vez del arreglo pieza por pieza.
- **Uno por error alto**, con sus capturas, su causa y a qué producto afecta.
- **Seguridad, aparte:** se avisa enseguida, nunca llega a un issue y el tablero se quita antes de compartir el lienzo.
- **Medios, bajos y mejoras;** los errores de la demo; las **descartadas**, con su motivo, para no volver a reportarlas.
- **Para el catálogo:** lo nuevo que encontró cada voz, con el texto listo.

**`~/odentia-qa/recorrido.md`:** una fila, con lo que pide «La mesa aprende» de `mesa.md`.

**El mensaje final**, en palabras simples: qué se recorrió, cuántos errores y mejoras se confirmaron y por cuáles empezar, cada decisión que produce un problema y cómo debería ser, las entregas listas en orden y lo que resuelve cada una, los candidatos a issue y, al cierre, las decisiones como pregunta con su sugerencia.

**Issue, solo con el sí:** uno por hallazgo aprobado, con las etiquetas `qa`, `bug` o `enhancement` y su `área: …`. Lleva el texto del informe, sin capturas ni datos de personas.

## 7. Cerrar

- Lo de «Para el catálogo» no se escribe en el repositorio durante la ronda: lo suma la entrega siguiente que toque el área, o un PR propio si el usuario lo pide.
- Si hubo demo en producción, se elimina desde la administración («Borrar demo», ADR 0096) y se verifica: no aparece en la lista, su dirección no abre y su fila de `admin.saas_demo` ya no existe. Si falla, se informa tal cual y la ronda no se da por cerrada.
- Se cierran los navegadores (`qa.mjs stop <voz>`), `entorno.sh down <ronda>`, se apaga lo encendido y se devuelve lo que las herramientas reescriben (`routeTree.gen.ts`). Lo de otras sesiones no se toca.

## 8. Antes de entregar

La llama `odentia-entrega` (su etapa 7) con el cambio implementado, probado y revisado, para verlo en la pantalla real antes de pedir el sí. Corre siempre, también en un cambio chico. Respecto de la ronda, cambia esto:

- **Al día con `main`.** Antes de lanzar, `git merge-tree` dice si la rama se une sola con `origin/main`. Si no, se pone al día primero: lo que se prueba debe ser lo que se unirá.
- **Dónde y qué:** en local, sobre la rama, en cada producto al que llega si es común; sin demo en producción. El cambio, lo vecino que puede haber roto y el recorrido base.
- **Qué voces:** las de «Por dónde entra cada cambio» de `odentia-entrega`, con el sistema y el riesgo de «Quién entra» de `mesa.md`. Si el cambio no se ve, al menos desarrollo.
- **El piso son los casos del acta y la lista de lo que cambia** («El expediente», en `mesa.md`): cada voz recorre los suyos y las líneas que le tocan, y marca el criterio de cada caso (cumple, no cumple o no se pudo ver); el novato los recibe como tareas, sin el criterio. Después, lo suyo.
- **La Ayuda:** el novato le pregunta cómo se hace cada caso; el auditor, o desarrollo si el auditor no entra, compara la respuesta con la pantalla y con «En la Ayuda» del acta. Una función nueva que la Ayuda no explica quedó a medias.
- **Confirmar**, como el apartado 4.
- **El informe** va en `~/odentia-qa/<fecha>-entrega-<rama>/`, con un resumen para el PR, sin lienzo ni issues. Cada hallazgo confirmado va a uno de estos grupos:
  - **Lo rompió o lo dejó a medias este cambio:** se corrige en el mismo PR y el verificador repite esos pasos hasta que pasan. Las voces no se vuelven a llamar.
  - **Ya estaba antes:** pendiente en el PR y en la memoria. Un fallo de permisos, aislamiento o datos no va al PR, porque el repositorio es público: solo al informe privado, y se le avisa al usuario.
  - **Decisión de producto:** a la parada del sí, como pregunta con su recomendación.
  - **Para el catálogo:** se suma a su catálogo en el mismo PR.
- **Una fila en `recorrido.md`**, marcada «antes de entregar» y con el número del PR.

## 9. Varios PR de una sesión

Un cambio es un PR. Si una sesión tiene varios PR abiertos del mismo sistema (una serie, o partes que fue abriendo), no corre una QA por cada uno: los junta en uno y la QA corre una sola vez ahí. Así se prueba lo mismo que se une, `main` corre su CI y despliega una sola vez, los choques se resuelven al juntar y se pide un solo sí.

1. **Juntar:** una rama nueva desde `origin/main` con `git merge` de cada rama, en orden. Lo que choca se resuelve aquí, sin reescribir commits.
2. **Un PR:** se abre con todo, y los otros se cierran con un enlace a él. Lo de dinero o firmas sigue en sus propios commits, y el PR lo nombra.
3. **La QA:** la de «Antes de entregar» (apartado 8), sobre ese PR, con las voces que piden el sistema y el riesgo de todo lo junto, y la lista de lo que cambia de todas las partes.

No se juntan PR de sesiones distintas, porque cada sesión conoce su cambio y lo corrige; los cubre el paso «Al día con `main`» del apartado 8. Tampoco se juntan PR de sistemas distintos ni un arreglo urgente, que sale solo.
