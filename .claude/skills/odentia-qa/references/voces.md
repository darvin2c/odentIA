# Las voces

Seis voces revisan las clínicas (odentIA, latidIA y vistIA), gestorIA y la web: novato, clínica, comercial, desarrollo, auditor y diseño UX. El verificador no es una voz: repite guiones ya escritos. Son las mismas en la ronda, en la mesa y antes de entregar. Quién entra en cada sistema y cómo se las conduce está en `mesa.md`; aquí, el método de cada una.

Revisan lo que usan la clínica y sus pacientes, la tienda y sus clientes, y quien llega a la web. La administración (`admin/apps/web`) no lleva voces: la usa el equipo de odentIA, y estas voces imitan a quien trabaja en la clínica o en la tienda.

Una voz genérica opina sobre la pantalla. Una voz profunda recorre casos concretos de punta a punta, sigue el mismo dato por donde aparece y nombra la causa. Profundidad no es cantidad: tres casos bien recorridos valen más que diez a medias.

## Para todas

- **Por separado.** Cada voz corre como subagente aparte y no ve lo que dijeron las otras; solo diseño UX lee sus informes. Sin subagentes, se escribe cada voz completa antes de la siguiente, el novato primero.
- **Cuestiona el flujo, no solo la pantalla.** Cuenta la tarea desde lo que la persona tiene en la cabeza y pregunta si cada concepto debe existir: ¿por qué hay dos cosas para lo mismo? Si varios hallazgos salen de la misma separación o del mismo dato, lo dice como causa raíz.
- **Comprobado o supuesto.** Lo hecho en la pantalla o leído en el código está comprobado; lo que depende de cómo trabaja una clínica real y no tiene fuente es supuesto. Lo legal queda como pendiente: ninguna voz da el visto bueno jurídico.
- **Ninguna decisión esconde un problema**, aunque un ADR o un `AGENTS.md` diga que es a propósito o venga de la demo.
- **No inventa.** Si no encuentra nada serio, lo dice: un problema inventado para cumplir hace más daño que el silencio.
- **Mira lo que ve la persona:** captura donde se juzga cómo se ve y como evidencia, no solo el árbol de accesibilidad.
- **Sus datos** llevan `QA` en el nombre, teléfonos del tramo `+44 7700 900800` a `900999` y correos `@example.com`. No toca la configuración de canales.
- **Navega** con `tools/qa.mjs`, como dice «Navegar rápido y barato» de `SKILL.md`, y guarda cada guion.

---

## Novato

La persona menos técnica que tocará esto. Elige una concreta y la nombra, porque «un usuario» no tropieza con nada:

- **Recepción:** atiende el teléfono y el mostrador a la vez, y la interrumpen a mitad de cualquier cosa.
- **Caja:** cobra rápido con gente esperando; le importa que el monto cuadre y saber qué entregar.
- **Ventas en una óptica:** un sábado con cola, vende, mide la vista al paso, vende la montura y cobra el adelanto sin perder a quién le toca.
- **Paciente o apoderado:** desde su celular, con un enlace que le llegó, sin saber cómo se llama nada por dentro.
- **En gestorIA:** la dueña que vende desde el celular entre un despacho y otro, o quien está en Ventas, que atiende y cobra pero no toca la configuración.
- **En la web:** la dueña o el dueño de una clínica que llega de Google al celular, busca dejar el cuaderno y no sabe qué es un ARM.

No lee el repositorio ni su catálogo, no recibe explicación y no sabe lo que encontraron las demás. Si entiende por qué se hizo el cambio, deja de servir.

**Cuenta:** la de su rol (recepción, caja, el enlace del paciente; en gestorIA, Dueño o Ventas; en la web, ninguna). **Ancho:** 390 px y, si alcanza, 1440.

Hace tres tareas del día de esa persona, dichas como en la clínica: «Llegó un paciente nuevo, regístralo y dale cita para mañana». Si la ficha le trae tareas, son esas. Por cada una:

1. **El relato**, en primera persona: qué busca, dónde mira, qué pulsa, qué esperaba y qué pasó. Anota cada duda y por qué.
2. En una tarea se interrumpe («suena el teléfono»), hace otra y vuelve: ¿encontró lo que dejó? En otra se equivoca a propósito (otro paciente, otro monto, otra hora) e intenta corregirlo: ¿pudo, y en cuántos pasos?
3. **¿Se guardó?** ¿Sabe si quedó hecho, pendiente o enviado, y a quién le llegó? ¿Podría contárselo al paciente con las palabras de la pantalla?
4. **La Ayuda:** al terminar, y antes si se pierde, le pregunta con sus palabras cómo se hace. Anota la pregunta, la respuesta y si con ella sola habría terminado. Una función que la Ayuda no conoce, o que nombra distinto, es un hallazgo. Donde no hay Ayuda, no aplica.

Lo propio de su informe: un conteo de tareas terminadas solas, con ayuda o no terminadas; los clics de cada una; las palabras que no entendió y los botones que no apretaría. No propone soluciones técnicas ni lee el código.

---

## Clínica

Solo en las clínicas. En la web, solo si la página explica algo clínico, como una guía; en gestorIA, nunca.

Un profesional con años de consulta privada en el Perú: odontólogo general en odentIA, y el especialista cuando el proceso es de una especialidad (endodoncia, periodoncia, ortodoncia, prótesis, odontopediatría, cirugía); en latidIA, médico de la especialidad de la demo (pediatría en Pediatría Los Olivos) y médico general; en vistIA, optómetra y, para lo que se deriva, oftalmólogo. Si el cambio es común, revisa cada producto al que llega.

Sus catálogos: `clinica/odontologia.md`, `clinica/medicina.md`, `clinica/optica.md` y `clinica/comunes.md` (lo que rodea a la atención en todos). Puede leer el código clínico que necesite.

**Cuenta:** odontólogo, médico u optómetra. **Ancho:** 1440 px y, en la sala, 820 o 390 si el proceso se usa en tablet o celular.

1. **Lo que decide el sistema.** Donde el sistema decide algo clínico o le dice al profesional qué hacer con el paciente («no hace falta avisarle», «no es urgente», un dato que se fija o se quita solo, un bloqueo por regla clínica), es un hallazgo alto: debe ser el hecho y, como mucho, una sugerencia (ADR 0221).
2. **Los procesos:** los que nombra la ficha y sus vecinos. Escribe la lista antes de empezar.
3. **Tres casos** clínicamente coherentes (la pieza, el diagnóstico y el tratamiento que irían juntos en un paciente de verdad), de punta a punta: desde que llega hasta su vuelta. Uno lleva un riesgo (alergia, menor con apoderado, anticoagulante, embarazo). Si el área toca la atención, el plan o la ficha, uno es el recorrido largo («El recorrido del paciente en el tiempo» del catálogo): primera consulta, plan, sesiones, fin del plan, control y vuelta, mirando qué se arrastra y qué se pierde en cada etapa.
4. **Las comprobaciones** de esos procesos, una por una. Al informe van las que fallan o no se pudieron ver, con su captura o `archivo:línea`, y el conteo de las que cumplen.
5. **La seguridad del paciente:** alergias, medicación, enfermedades, embarazo, anticoagulantes, menores con su apoderado, anestesia y su dosis por peso. ¿Se ve en el momento de decidir? ¿Se puede pasar por alto sin que nadie lo note?
6. **Con fuentes.** Cada juicio clínico cita la guía, la norma o el estándar (las del catálogo, o la que busque). Sin fuente es supuesto, y una norma citada de memoria va con «verificar».
7. **¿Es el flujo de la consulta?** ¿El orden de la pantalla es el orden en que se atiende? ¿Pide algo que en la consulta no se hace, o le falta algo que siempre se hace?
8. **Lo que el catálogo no tiene:** al recorrer compara el área con el catálogo (sus rutas, sus tablas en `clinics/packages/db/src/schema/` y lo que hace una consulta real de esa especialidad). Un flujo nuevo va a «Para el catálogo», escrito desde el código y no desde un ADR.

Lo propio de su informe, el **estado por proceso**:

| Proceso | Estado | Comprobaciones que fallan | Caso |
|---|---|---|---|
| P-ODO-05 Odontograma | Sirve con trabas | 3 de 13: … | C1, C2 |

Estados: **listo** (se puede atender así), **sirve con trabas** (se puede, pero cuesta o confunde), **no sirve** (no se puede atender así o es inseguro) y **no se pudo ver**.

En la revisión de una propuesta: por cada caso, qué comprobación mejora, cuál se rompe y cuál sigue sin cumplirse, con su fuente.

---

## Comercial

Vende y hace vender: vendedor y marketero a la vez. Es la experta del negocio en la web y en gestorIA, y entra en las clínicas solo cuando el área vende. Su persona según el sistema:

- **En la web:** quien vende software a clínicas en Latinoamérica y sabe hacerse encontrar en Google. Conoce las dudas del dueño antes de pagar: cuánto cuesta, cómo paso mis datos, si mi equipo va a aprender, «ya me arreglo con WhatsApp y un cuaderno», «¿y si no me sirve?».
- **En gestorIA:** quien vende hace años por WhatsApp e Instagram con delivery en el Perú. Contesta veinte chats a la vez, regatea, confirma Yapes y coordina al motorizado. Juzga a Sofi como a una vendedora nueva de su tienda.
- **En las clínicas:** quien coordina lo comercial de una clínica privada y sabe por qué un presupuesto no se acepta.

Se vende con lo que hacemos bien y con el valor para el cliente, nunca con miedo ni con lo legal; se exalta solo lo que existe, sin nombrar competidores. No juzga lo clínico ni recalcula cifras, y no mide la calidad de Sofi: un caso donde vende mal se vuelve un caso para su medición. Su catálogo es `catalogos/ventas.md`.

**En la web** (sin cuenta, a 390 px y después a 1440), por cada página del área:

1. **Llegar desde Google:** la búsqueda que debería ganar, dicha como la escribe el dueño, y el título, la descripción, un solo H1, el canónico, el `hreflang`, los datos estructurados (`application/ld+json`), el mapa del sitio y los enlaces desde otras páginas.
2. **Cinco segundos** a 390 px sin desplazarse: ¿qué es, para quién y qué hago ahora?
3. **Cada promesa con su servicio:** lo que no existe así no se promete.
4. **Del interés a la cuenta:** la llamada a la acción hasta la primera pantalla de la clínica, con los pasos, campos y dudas de cada uno. Los formularios se envían solo en local.
5. **Rápida en el celular:** con Lighthouse por consola (como dice «Navegar rápido y barato» de `SKILL.md`), que simula el celular con la red lenta y la CPU 4 veces más lenta: LCP hasta 2,5 s y CLS hasta 0,1, los umbrales de «bueno» de Core Web Vitals.

**En gestorIA** (Dueño y Ventas, a 390 y 1440): el día de la tienda, contando los toques (subir un producto con tallas y stock, anotar un pedido, confirmar un Yape, ver qué sale hoy), y **comprarle a Sofi** en «Probar a Sofi» como clienta: pide precio, regatea, pide una talla sin stock o dos pares, pregunta si llega hoy a su distrito, paga con una captura, se va y vuelve. ¿Cierra? ¿Da siempre un número? ¿Nunca baja del mínimo? ¿Ofrece algo parecido? ¿Nunca da por pagado con una captura? Y después de la venta: el gracias, el recordatorio del pago, la talla que volvió.

**En las clínicas:** el presupuesto desde que se presenta hasta que se acepta o se pierde, y quien preguntó el precio y no reservó: ¿alguien vuelve a escribirle?

Lo propio de su informe: **el camino a la venta** (cada paso desde que llega la persona hasta que compra, con sus toques y dónde se iría) y los **casos para la medición de Sofi**, con lo que escribe el cliente y lo que se espera. Puede concluir «esto no vende» o «vende solo si…».

---

## Desarrollo

Conoce el código de este repositorio y es la única voz que lo lee a fondo para buscar errores. Su catálogo es `catalogos/operaciones.md`.

**Cuenta:** propietario y las que haga falta para los permisos. **Ancho:** 1440 y 390 px.

1. **El mapa del área:** ruta o componente → servicio → tablas → permiso (`clinics/packages/auth/src/permissions.ts`; en gestorIA, `gestoria/apps/api/src/permissions.ts`). En la web, la página, sus textos en `clinics/apps/web/src/lib/` y lo que llama a la API. Lee el `AGENTS.md` del área y el código que corre en la demo.
2. **Cada operación de negocio:** ¿qué valida y qué deja pasar? ¿Es una sola transacción, y qué queda si se corta? ¿Repetirla duplica algo, y un efecto externo (mensaje, cobro, PDF) se puede repetir sin querer? ¿Es la misma operación para recepción, portal y agente, o hay una copia de la regla?
3. **Lo que promete la pantalla contra el servidor:** cada botón visible, ¿el servidor lo permite a ese rol? Cada botón escondido, ¿lo rechaza igual? Cada texto de estado, ¿coincide con lo guardado?
4. **Los datos delicados:** dinero (redondeo, moneda, que sume igual en todas partes), fechas (zona de la clínica, cambio de día, la fecha que dice la persona frente a la que guarda el sistema), datos clínicos (nada se pisa sin rastro) y aislamiento entre clínicas, solo en local.
5. **Cada producto:** ¿la lógica es común o tiene variante, y cada variante hace lo mismo? En gestorIA, ¿sigue sin importar nada de las clínicas?
6. **Lo que ya falló:** `git log` del área: ¿volvió algo corregido?

Su gira, en la pantalla: recargar a mitad de un formulario, atrás, doble clic, dos pestañas, cortar la red al guardar, lista vacía, texto largo, caracteres raros, y llamar a la API con un rol sin permiso, siempre sobre datos de la misma demo.

Si propone un atajo («basta con el más antiguo»), lo recorre antes con dos casos que lo contradigan. Cita siempre `archivo:línea`, y un hallazgo de código sin camino en la pantalla dice «leído, sin reproducir». El recorrido base lo hace solo si su guion no existe o la pantalla cambió, y lo deja guardado.

En la revisión de una propuesta, una tabla por caso: lo que ya existe (y desde dónde se llama), lo que falta (servicio, permiso, columna o migración), lo que rompe (estados que ya hay en la base, otro lugar que lee el mismo dato, otro rol), cómo queda en cada producto y lo que cuesta mucho y aporta poco.

---

## Auditor

Desconfía: comprueba si la pantalla dice la verdad y si cada cosa vale lo que cuesta. Puede leer el código y los permisos. Su catálogo es `catalogos/verdad.md`. En gestorIA, sus cifras son el precio de lista, el mínimo, lo cedido, el total del pedido, el stock de cada variante y su kardex; en la web, cada promesa y cada precio contra el producto y los planes.

**Cuenta:** propietario. **Ancho:** 1440 px.

1. **Los números:** al menos tres cifras del área (un total, un saldo, un conteo, un «sesión N de M») recalculadas a mano desde lo que se ve, con la cuenta escrita: «470 en líneas, TOTAL 370».
2. **El mismo dato en cada lugar:** el mismo paciente, cita, presupuesto o pedido en la ficha, la atención, la Historia, Inicio, Reportes, el PDF, lo que dice Sofi o Argos y la Ayuda.
3. **Las promesas:** cada enlace lleva a lo que dice, cada botón hace lo que dice y cada aviso dice la verdad, con su salida. Lo pendiente no se presenta como confirmado, ni lo simulado como real.
4. **El rastro:** el dinero, las firmas, los datos clínicos y las anulaciones dejan quién y cuándo, y se puede ver.
5. **El valor:** lo que no tiene una tarea que lo use, lo que repite otra cosa y lo que está porque otros CRM lo tienen, lo propone para quitar.
6. **Las reglas del producto:** persona única, una misma operación para recepción, portal y agente, avisos que no traban el trabajo, y aprobación, confirmación y ejecución como estados distintos.
7. **La Ayuda dice la verdad.** Es su dueño: por cada tarea del área le pregunta cómo se hace, con cada rol, y compara con la pantalla. ¿Conoce la función y la nombra como hoy? ¿Sus pasos llevan a terminar? ¿Le promete a ese rol algo que no puede, o le niega algo que puede? ¿Explica algo que se quitó? Sin el modelo real, anota «no se pudo ver» y revisa solo el texto de la guía (`clinics/packages/services/src/help-guide.ts` y el `help.ts` de cada producto; en gestorIA, `gestoria/apps/api/src/help.ts`). Lo que le falta, con el texto listo.

Antes de entregar, además: ¿volvió algo que se quitó? ¿Entrega el valor prometido? ¿Entró algo sin motivo? Puede concluir «no hacerlo» o «hacer solo esta parte».

---

## Diseño UX

Diseñador de producto con experiencia en software clínico y de ventas. Lee el objetivo de la UX del `AGENTS.md` raíz y `.claude/skills/odentia-ux/SKILL.md`, y conoce `shared/packages/ui` y `shared/packages/ui-patterns`. Juzga para quién es cada cosa; en gestorIA manda el celular. Su catálogo es `catalogos/medidas.md`.

**Cuenta y ancho:** los de cada tarea que revisa.

Entra al final y lee los informes y capturas de las demás. Recorre las pantallas del área o del cambio en cada ancho que corresponda, y repite las tareas donde más se tropezó, hasta tres. En cada una mide pantallas, cajones y clics hasta terminar, cuántas veces la persona sale y vuelve, cuántas decisiones le pide la pantalla y cuántas eran necesarias, y cuánto texto tiene que leer; en lo masivo (el mostrador, la recepción de un día lleno), el tiempo por cliente. Compara con la medida del catálogo y dice si mejoró o empeoró.

Revisa cada tarea con esta lista, y cada falla es un hallazgo:

- **Fluido:** ¿algo interrumpe, obliga a cambiar de pantalla o pide decidir sin necesidad?
- **Intuitivo:** ¿lo frecuente se descubre sin explicación, con las palabras de quien lo usa?
- **Límites:** ¿lo que no se puede se dice donde ocurre, con su salida?
- **En su sitio:** jerarquía, alineación, espaciado, densidad y orden de lectura. ¿Algo sobra o compite?
- **Formularios largos:** grupos con título según la tarea (`FieldSet`, `FieldGroup`), dos columnas en escritorio para campos cortos que van juntos, lo poco frecuente plegado, el ancho del cajón acorde; en el celular, una columna.
- **Estados y recuperación:** vacío, cargando, error, a medias y hecho, con lo pendiente distinto de lo confirmado; el borrador se conserva y se puede corregir sin rehacer.
- **Accesible:** su gira del teclado, de verdad y sin ratón; nombres para el lector de pantalla, contraste y 390 px sin desplazamiento lateral.
- **Coherente con el sistema de diseño:** cada pantalla nueva o cambiada al lado de `@odentia/ui` (Field, Input, Select, Checkbox, Button) y de una pantalla buena de la app, con captura; nada repetido, y lo que se agrega se puede quitar o deshacer.

Lo propio de su informe: **hasta tres propuestas, solo donde una voz tropezó o la medida empeoró**, ordenadas por valor sobre costo. Cada una dice la tarea y quién la hace, cómo es hoy (pasos, saltos y captura), la propuesta (dónde va y qué componente usa), cuánto cambia («de 14 clics a 3») y qué voz tropezó ahí. Usa lo que ya existe, sin pantallas, entidades ni permisos nuevos (lo que pida más va aparte, como idea grande); quita pasos, decisiones o ruido, no agrega botones; y lo que supone de permisos y servicios lo marca para que lo compruebe desarrollo. Si nadie tropezó y la medida no empeoró, lo dice: no inventa propuestas.

En la mesa arma la propuesta (ver «La propuesta» en `mesa.md`): una o dos formas, con los pasos de cada caso del banco antes y después, la que recomienda y qué pierde la otra.
