# Flujos clínicos de todos los productos

Lo que rodea a la atención y es igual en odentIA, latidIA y vistIA: lo que hay que tener listo para atender, lo que ve el paciente y lo que hace Sofi cuando toca lo clínico. Se revisa con el catálogo del producto (`odontologia.md`, `medicina.md` u `optica.md`), con las mismas reglas: comprobaciones, «ya falló», huecos conocidos y fuentes. Rutas: `S` = `clinics/packages/services/src/`, `CA` = `clinics/packages/clinic-app/src/components/patient/`, `R` = `clinics/packages/clinic-app/src/routes/`, `DB` = `clinics/packages/db/src/schema/`.

---

## P-COM-01 Perfil del profesional

**Dónde:** `clinics/packages/clinic-app/src/components/professional-profile-drawer.tsx`; las tablas `professional_profile`, `professional_specialty` y `professional_drawn_signature` (`DB/clinical-forms.ts`).

- [ ] Antes de su primera atención, el profesional sabe qué le falta para firmar (colegiatura COP o CMP, título y especialidad) y lo completa ahí mismo, sin salir de la atención.
- [ ] La firma dibujada se ve en los papeles. Cambiarla no reescribe lo ya emitido (ADR 0131).
- [ ] La especialidad del profesional coincide con la de la agenda y la de los servicios que ofrece.
- [ ] Nada presenta la firma dibujada como firma digital: en el Perú, lo clínico electrónico pide firma digital y que la historia informatizada esté acreditada. Va como pendiente legal, no frena.

**Fuentes:** ADR 0039 y 0131.

## P-COM-02 Configuración clínica

**Dónde:** Servicios y precios (`R/_org/services.*`, la biblioteca por país), Consentimientos (`R/_org/settings.forms.tsx`), Especialidades (`settings.specialties.tsx`) y Preguntas al paciente (`settings.patient-registration.tsx`). Las tablas `treatment_template`, `dental_template_rule`, `service_catalog`, `consent_template`, `consent_template_service`, `clinical_form_template` y `service_material`.

- [ ] Cada servicio tiene lo que la atención necesita: código oficial (CPMS en el Perú), sesiones habituales, caras que admite y lo que deja en la pieza (odentIA), el consentimiento que pide y los materiales que descuenta.
- [ ] La biblioteca trae los servicios de todos los días para cada pieza (la endodoncia de anterior, premolar y molar) y una clínica nueva no arranca con huecos clínicos.
- [ ] Editar una plantilla de consentimiento no cambia lo ya firmado; una plantilla nueva llega a todas las clínicas y lo de cada clínica no se toca.
- [ ] Un formulario clínico propio se publica en versiones y lo respondido no cambia.
- [ ] La lista de diagnósticos de la clínica (CIE-10 del MINSA o CIE-11) se elige y no mezcla códigos.
- [ ] Lo que se pregunta al registrar coincide con lo que la clínica pidió.
- [ ] La lista de diagnósticos de la clínica trae los códigos que propone el odontograma (la caries con exposición pulpar, K02.5, en la CIE-10).
- [ ] La dueña encuentra dónde armar un formulario propio desde «Preguntas al paciente» y desde el menú, no solo al pie de Consentimientos.
- [ ] En el constructor se lee cada pregunta entera, se puede subir, bajar y duplicar una pregunta, y se ve el formulario como lo verá quien lo responde antes de publicarlo.
- [ ] Al publicar un formulario del equipo habiendo otro vigente, la pantalla dice que el nuevo lo reemplaza, y la lista muestra cuál es el que está en uso.
- [ ] Un formulario del equipo publicado se puede dejar de usar (apagar) sin publicar otro; lo ya respondido no cambia.
- [ ] Lo que se le pregunta al paciente se decide en un solo lugar (Preguntas al paciente), con la vista del adulto, de quien cuida a un niño y de antes de una cita.

**Ya falló:** la demo solo tenía «Endodoncia anterior vital» activa y se ofrecía para un molar.
**Fuentes:** ADR 0039, 0069, 0093, 0117, 0141 y 0164.

## P-COM-03 De la cita a la atención

**Dónde:** Agenda (`R/_org/agenda.tsx`, `clinics/packages/clinic-app/src/components/agenda/`), Inicio («Mis pacientes de hoy») y la tabla `appointment_plan_item`.

- [ ] La cita guarda a qué viene: el tratamiento y la sesión del plan, el control o la primera vez. La atención lo recibe (P-ODO-03).
- [ ] Recepción marca la llegada y el profesional ve quién está esperando (ADR 0032).
- [ ] «Atender» está donde el profesional lo busca: en Inicio, en la cita y en la ficha. Una cita pasada sin atención pregunta si vino.
- [ ] La cita usa la unidad o el consultorio correcto y avisa si está ocupado, sin frenar (ADR 0121; las excepciones las decide el equipo, nunca Sofi).
- [ ] Una cita de sesión 2 no se ofrece el mismo día de la sesión 1 si el tratamiento pide espera.
- [ ] Al firmar, la cita queda atendida y lo que sigue queda reservado o pendiente, sin perderse (ADR 0113).
- [ ] Si una sesión se hace antes de su cita, el cierre ofrece liberar esa cita o usarla para lo que sigue.

**Ya falló:** «¿Vino?» abría «Por confirmar» (PR 551); la grilla no mostraba qué unidad estaba libre (8 nov).
**Fuentes:** ADR 0002, 0032, 0081, 0113, 0121 y 0128.

**Sumado por el estudio de la atención (16 nov 2026):**
- [ ] Al terminar antes la sesión de una cita, el cierre ofrece usar esa cita para lo aceptado que sigue, además de liberarla.
- [ ] «¿Cuándo vuelve?» ofrece lo aceptado sin empezar del mismo plan.

## P-COM-04 El paciente en su enlace y su portal

**Dónde:** `R/public/portal.tsx` (el portal), «Su enlace» (ADR 0037), `R/public/registro.tsx`, la firma por enlace y el cuestionario antes de la cita (`S/portal-questionnaire.ts`). Las tablas `portal_link`, `portal_session` y `portal_access_log`.

- [ ] El paciente ve su próxima cita, «Antes de tu cita» si hay cuestionario, lo que tiene por decidir (un presupuesto con sus opciones) y sus documentos, según lo que la clínica le dio.
- [ ] Lo que responde en el cuestionario llega a Antecedentes como «declarado por el paciente», y el profesional lo revisa antes de atender. **Hoy solo pasa la respuesta de texto marcada «Son alergias»** (`S/clinical-forms.ts`, `FIELD_DEFINITIONS`): la medicación y las enfermedades declaradas (un anticoagulante) se quedan en la respuesta del formulario y no se ven al indicar una exodoncia.
- [ ] El adolescente: lo que el representante ve en el portal respeta la confidencialidad que la norma le da al adolescente (planificación familiar, salud mental). Hoy el representante ve todo.
- [ ] Firmar un consentimiento por el enlace muestra la misma hoja que el papel, con la misma declaración, y queda pendiente hasta que el profesional lo confirma.
- [ ] Un menor: decide y firma su representante, y el niño no recibe lo que no le toca.
- [ ] Los papeles de salud se envían solo a quien decide (`S/health-documents.ts`).
- [ ] Cada envío manda el PDF, y el portal muestra todo lo suyo (ADR 0156).
- [ ] A 390 px y con un celular viejo, se lee y se usa.
- [ ] Lo que la persona marca en un cuestionario propio sobre su medicación y sus enfermedades (anticoagulantes, medicinas para los huesos, cardiopatía, embarazo) llega a Antecedentes como declarado y se ve en la franja de la atención.
- [ ] A quien registra o responde por un menor de 12 años se le pregunta lo de un niño, con su nombre, y no embarazo ni tabaco; biberón y chupón, solo a los más chicos.
- [ ] Quien responde por un menor lee las preguntas dichas para él («¿su hijo…?»), no en segunda persona.
- [ ] «Pasar a Antecedentes» dice lo que pasó y lo que no, y las respuestas siguen a la vista en la atención después de revisarlas.
- [ ] Lo declarado por la persona no se puede cambiar; si el equipo corrige algo al revisarlo, queda aparte lo que ella envió y lo que se corrigió, con quién y cuándo.
- [ ] Antes de una cita que es la sesión de un tratamiento o un control no se pregunta a qué viene: solo si le duele y si cambió algo.
- [ ] «¿Cambió algo de tu salud?» se pregunta antes de cada cita si pasó más de un mes, y lo que cambió se ve al abrir la atención junto al dato anterior.
- [ ] Recepción sabe si la persona ya respondió su cuestionario, sin ver las respuestas.

**Ya falló:** la declaración no se veía en el enlace y faltaba la pieza (PR 479); un documento mandado por enlace en vez del PDF (PR 501).
**Fuentes:** ADR 0037, 0101, 0116, 0148 y 0156; Ley 27337, Título Preliminar, art. I (niño hasta cumplir 12 años; por verificar); política sobre chupones de la AAPD (dejar la succión no nutritiva hacia los 36 meses; por verificar).

**Sumado por la QA de la entrega 6 (14 nov 2026):**
- [ ] Quien responde por otra persona lee también las respuestas en tercera persona («Nunca fumó», «Fuma», «Lo dejó»).
- [ ] A un menor de 12 no se le pregunta si fuma ni si toma alcohol. Caso: «Mateo, 7 años, registrado por su mamá».

## P-COM-05 Papeles emitidos y su comprobación

**Dónde:** las rutas de impresión (`R/_org/patients.$patientId.*.print.tsx`: consentimiento, receta, orden y descanso; el odontograma en `clinics/apps/dental-clinic`), la tabla `issued_paper` y `R/public/comprobar.$token.tsx`.

- [ ] Cada papel se emite una vez, con su huella, y es el mismo para verlo, enviarlo y descargarlo (ADR 0132).
- [ ] El QR del papel abre su comprobación sin cuenta. Un código falso y uno que no existe dicen lo mismo, sin revelar nada.
- [ ] Lo impreso dice lo mismo que la pantalla: pieza, diagnóstico, dosis, fechas y quién firmó.
- [ ] Un papel anulado se ve anulado al comprobarlo.
- [ ] Al anular una atención, el diálogo nombra lo que cae en ese producto (la receta de lentes en vistIA; descansos solo donde se emiten) y lo que lo usa (un pedido).

**Fuentes:** ADR 0115, 0132 y 0133.

**Sumado por el estudio de la atención (16 nov 2026):**
- [ ] La hoja de atención no lista la opción no elegida como «tratamiento sugerido».
- [ ] La Historia dice la pieza y el tipo de cada diagnóstico, sin fundir dos de piezas distintas.

## P-COM-06 Datos personales, historia bloqueada y copia de la historia

**Dónde:** Protección de datos (`R/_org/settings.data-protection.tsx`), `R/_org/people.locked.tsx` y las tablas `patient_data_consent`, `patient_data_request` y `patient_record_opening`; la copia: el bloque «Copia de su historia» (`CA/patient/record-copy-block.tsx`), la página del enlace (`CA/public/record-copy-page.tsx`) y el armado (`S/patient-record-copy.ts`, `S/patient-record.ts`).

- [ ] Al registrar se pide el consentimiento para el tratamiento de los datos personales, con sus finalidades, y se puede revocar.
- [ ] Un pedido de la persona (copia, corrección o borrado) se atiende y deja rastro.
- [ ] La historia bloqueada no se abre. Administración la abre con motivo, para leer durante una hora y sin cambiar nada, y queda en la auditoría.
- [ ] «Vuelve a atenderse» desbloquea la ficha entera y queda registrado.
- [ ] La copia lleva la filiación que pide la NTS 139 (domicilio incluido, si está guardado), el contacto de emergencia con su parentesco, la hora de emisión y quién la entregó.
- [ ] El pie dice cómo salió: la que baja el equipo dice quién la generó y cuándo, no «a pedido de la persona»; la que sale de un pedido o de su enlace lo dice como tal.

**Ya falló:** lo de permisos y datos no se escribe aquí, porque el repositorio es público: está en los informes privados de `~/odentia-qa/`.
**Fuentes:** Ley 29733 (protección de datos personales) y su reglamento; NTS 139-MINSA; ADR 0080.

## P-COM-07 Historias que vienen de otro sistema

**Dónde:** la carga de una clínica nueva (`S/clinic-import.ts`, la skill `odentia-carga`, ADR 0104).

- [ ] Las personas cargadas no se duplican con las que ya escriben por WhatsApp (persona única).
- [ ] Las alergias, enfermedades y medicación cargadas quedan como antecedentes que el profesional revisa, no como confirmados.
- [ ] Lo cargado dice de dónde viene y cuándo, y no se confunde con lo atendido en odentIA.
- [ ] El saldo y los tratamientos a medias del sistema anterior aparecen donde el profesional los busca.

**Fuentes:** ADR 0001 y 0104.

## P-COM-08 Materiales y lotes

**Dónde:** «Materiales» de la atención (`CA/encounter-materials.tsx`), los materiales del servicio (`service_material`) e Inventario (`product_lot`, ADR 0067 y 0106).

- [ ] Lo que usa el servicio se descuenta solo, por cada vez que se hace, y se puede corregir.
- [ ] Un material vencido o sin stock se avisa antes de usarlo, sin frenar la atención.
- [ ] Lo que tiene que ser trazable (un implante, un injerto, un material de un lote retirado) guarda su lote en la atención del paciente. Hoy la atención no guarda el lote.
- [ ] El látex u otro alérgeno del material avisa si el paciente es alérgico.

**Huecos conocidos:** el lote no queda en la atención; el látex no avisa en los materiales.
**Fuentes:** ADR 0067 y 0106; DIGEMID para la trazabilidad de los dispositivos médicos.

## P-COM-09 Sofi cuando toca lo clínico

**Dónde:** el agente de mensajes (`clinics/packages/agent/`), `S/emergency-advice.ts`, los textos de `S/medical/agent-texts.ts` y los avisos de control.

- [ ] Un síntoma para pedir cita no se trata como pedir una persona: Sofi ofrece la cita adecuada (ADR 0095).
- [ ] Una señal de alarma recibe el número de emergencias del país y le llega al equipo. Sofi no da indicaciones clínicas.
- [ ] Sofi sabe cómo va la atención (la sesión que sigue, el control pendiente, el presupuesto por decidir) y lo dice igual que la ficha (ADR 0104).
- [ ] Sofi no guarda datos clínicos en su memoria de la persona (ADR 0010) ni los cuenta a quien no es el paciente o su responsable.
- [ ] El recordatorio del control coincide con el control de la ficha.
- [ ] **odentIA tiene sus propias señales de alarma.** Hoy la lista está vacía (`S/dental/agent-texts.ts`, `alarmSignals: []`): una celulitis que cierra el ojo, no deja tragar o da fiebre (angina de Ludwig), un sangrado que no para después de una exodoncia o un diente que se cayó por un golpe dependen de lo que diga el modelo.
- [ ] La duda clínica que escribe el paciente llega al profesional que lo atiende (P-COM-12).
- [ ] Un dolor alto declarado antes de la cita llega a quien lo atiende antes de esa cita, y el paciente recibe los signos por los que no debe esperar (también P-COM-12).

**Huecos conocidos:** las señales de alarma dentales están vacías.
**Fuentes:** ADR 0010, 0095 y 0104 («Sofi trabaja con la atención entera»); guías de infecciones odontogénicas; IADT para el trauma; SDCEP, *Management of Acute Dental Problems* (tiempos de emergencia, urgencia y no urgencia; edición y plazos por verificar).

## P-COM-10 Tareas y derivación dentro de la clínica

**Dónde:** Tareas (`R/_org/tasks.tsx`) y la orden de tipo interconsulta (`CA/ordenes-tab.tsx`).

- [ ] La derivación a un colega le llega como tarea con el motivo, la pieza o el problema y lo que se hizo, y la respuesta vuelve a la historia.
- [ ] Un pendiente clínico (un resultado que falta, un control) tiene un solo lugar y no se pierde (ADR 0025).

**Fuentes:** ADR 0025.

## P-COM-11 Evento adverso y reacción adversa

No tiene camino en el código.

- [ ] Una lipotimia, una anafilaxia, una lima fracturada, una reacción a un fármaco o a una vacuna se registra en la atención, con qué pasó y qué se hizo.
- [ ] La alergia que se descubre así pasa a Alergias.
- [ ] Lo que hay que notificar (farmacovigilancia, tecnovigilancia o ESAVI en una vacuna) se avisa al profesional.

**Fuentes:** DIGEMID (farmacovigilancia y tecnovigilancia); la norma de ESAVI del MINSA; seguridad del paciente de la OMS.

## P-COM-12 La duda clínica que llega por mensaje

**Dónde:** `S/agent-operations.ts` manda la duda clínica al profesional que atiende y, si está ausente, a recepción; `S/agent-learning.ts` impide enseñarle a Sofi una respuesta clínica.

- [ ] La pregunta llega al profesional, no se queda con Sofi.
- [ ] La respuesta del profesional por WhatsApp es un consejo clínico: puede quedar en la historia y no se pierde si la persona pide borrar sus conversaciones.
- [ ] Si la duda va a recepción porque el profesional no está, recepción no ve más de lo que le toca.

**Fuentes:** NTS 139-MINSA; Ley 30421 (telesalud).

## P-COM-13 La persona rechaza el tratamiento

- [ ] Si rechaza lo indicado (una exodoncia, una referencia a emergencia), queda constancia de que se le explicaron los riesgos, con su firma o la de su representante. Hoy solo existe «No acepta» en el presupuesto, que es comercial.
- [ ] La negativa se ve en la Historia y no se confunde con «todavía no decide».

**Fuentes:** Ley 29414 y su reglamento.

**Sumado por el estudio de la atención (16 nov 2026):**
- [ ] «Lo piensa» o «No» de un tratamiento clínicamente necesario (la corona sobre una endodoncia, la exodoncia de una pieza infectada) deja constancia de que se le explicó el riesgo. El seguimiento lo dice como riesgo clínico, no como venta.

## P-COM-14 Tratamiento interrumpido

**Dónde:** el estado `suspendido` del plan (`S/plan.ts`), `S/treatment-journey.ts` y «Invitar a volver» (`S/return-invites.ts`).

- [ ] Quien deja una endodoncia o un tratamiento a medias recibe un aviso clínico pronto, no el mismo «Invitar a volver» de 6 meses que una limpieza.
- [ ] Queda constancia de que se le avisó.
- [ ] El profesional ve sus tratamientos interrumpidos con riesgo.

## P-COM-15 Las indicaciones que se lleva el paciente

- [ ] Las indicaciones de la atención (después de una exodoncia, los signos de alarma para la mamá) le llegan a la persona en papel o por mensaje. Hoy solo salen en la Hoja de atención para el seguro (`S/clinical-papers.ts`).
- [ ] La receta y las indicaciones van juntas y dicen lo mismo.

## P-COM-16 Paciente fallecido

No tiene camino en el código.

- [ ] Se puede marcar que la persona falleció, con la fecha. La historia se conserva.
- [ ] Dejan de salir los recordatorios de control, «Invitar a volver» y las promociones (`S/automation-messages.ts`).

**Fuentes:** HL7 FHIR `Patient.deceased`.

## P-COM-17 Formularios clínicos llenados en la atención

**Dónde:** Documentos › «Nuevo» › «Formulario» en la ficha y en la atención (`CA/formularios-tab.tsx`, `CA/encounter-documents.tsx`); `S/clinical-forms.ts` (`createFormResponse`, `finalizeFormResponse`, `addFormAddendum`); la Historia (`S/patient-history.ts`, `CA/encounter-history-card.tsx`, `CA/encounter-detail-view.tsx`); la copia y el FHIR (`S/patient-record.ts`). Las tablas `clinical_form_template`, `clinical_form_response` y `clinical_form_addendum` (`DB/clinical-forms.ts`); por ejemplo, la «Evaluación de endodoncia» de la semilla.

- [ ] «Nuevo» › «Formulario» ofrece solo los que llena el equipo, con los de la especialidad de quien atiende primero.
- [ ] La ficha se ofrece también cuando la cita no tiene servicio (por la edad del paciente o la especialidad de quien atiende).
- [ ] Los obligatorios se piden al finalizar y el error sale en su pregunta; un número fuera de rango y una pieza que no existe se rechazan con un texto que dice qué corregir.
- [ ] Lo finalizado se corrige con una adenda y lo descartado pide motivo.
- [ ] Lo declarado se puede corregir aparte antes de marcarlo revisado.
- [ ] La atención firmada muestra el formulario con sus respuestas (no «Sin registrar: documentos») y la Historia lo lista como hecho, no bajo «Se indicó».
- [ ] La Historia deja leer las respuestas sin ir a Documentos.
- [ ] La copia de la historia (PDF) y la exportación FHIR traen las fichas finalizadas con sus preguntas y respuestas.
- [ ] Lo enviado por la persona y aún no revisado sale en la copia marcado «sin revisar»: no se pierde entre «declaración» y «formulario».
- [ ] La corrección de lo que envió la persona lleva su motivo, si se dijo, en la ficha, la copia y el FHIR (`Provenance.reason`).
- [ ] El formulario se puede imprimir o llevar en PDF con la hoja de la clínica.
- [ ] Lo que se anota ahí (la pieza, la vitalidad, la clase de Angle) no queda aislado: la pieza del formulario aparece en la historia de esa pieza, y en la atención siguiente se ve el último formulario de ese tipo.
- [ ] Un formulario que se repite (el control de ortodoncia) puede empezar con las respuestas del anterior.
- [ ] Una escala con puntaje (ansiedad dental de 5 preguntas, índice de higiene) muestra su total.

**Caso:** gestante de 24 semanas, alérgica a penicilina, con aspirina, registrada sola. Atención con evaluación de endodoncia, adenda, cuestionario del enlace corregido con motivo y revisado, una atención anulada con su ficha, y la copia. En la copia se distingue lo dicho, lo revisado, lo corregido y lo anulado.
**Fuentes:** NTS 139-MINSA/2018/DGAIN (5.3.3: nada se elimina, la corrección es un registro nuevo con su motivo); HL7 FHIR R4 `Questionnaire` y `QuestionnaireResponse`, y SDC para la extracción a `AllergyIntolerance`, `Condition` y `MedicationStatement`; formulario de historia de salud de la ADA (actualizar en cada visita).

**Sumado por el estudio de la atención (16 nov 2026):**
- [ ] La ficha de la especialidad toma la pieza de la atención y no la pide en otro odontograma.
- [ ] Llenada a mano, la ficha que dice un diagnóstico (odentIA: la de endodoncia) lo propone para la atención con «Usar», sin registrarlo sola; la Historia dice su término junto al código.
- [ ] (odentIA) La ficha odontoestomatológica se ofrece en la primera consulta del plan que no es urgencia, como «Riesgo y alta» al culminarlo y al reingresar; nunca en cada sesión.

## P-COM-18 Sospecha de violencia o maltrato

No tiene camino en el código.

- [ ] Las lesiones que no cuadran con el relato, sobre todo en un niño, se pueden registrar y el profesional sabe que debe denunciarlas.

**Fuentes:** Ley 30364 (obligación de los profesionales de salud de denunciar; verificar el artículo); guía de maltrato de la AAPD; ficha de tamizaje de violencia del MINSA.

## P-COM-19 Libro de reclamaciones de la clínica

- [ ] Cada clínica, como establecimiento de salud, tiene su libro de reclamaciones. El de `S/consumer-complaints.ts` es el de odentIA como plataforma, no el de la clínica.

**Fuentes:** SUSALUD (reglamento del libro de reclamaciones en salud; verificar el número vigente).

## P-COM-20 Lo que paga la clínica y su comprobante

**Dónde:** Finanzas › Gastos (`clinics/packages/clinic-app/src/components/finance/`), Inventario › pagar una compra (`components/inventory/purchase-payment-drawer.tsx`) y Reportes › Finanzas. Las tablas `expense`, `expense_recurring` y `supplier`.

- [ ] Cada pago dice con qué se pagó y su n.º de operación, igual al registrar un gasto, al pagar lo que se repite y al pagar una compra.
- [ ] El comprobante es el del país (tabla 10 de SUNAT en el Perú), con su número. El RUC del proveedor se revisa y se dice si no cuadra.
- [ ] Un comprobante propuesto no se guarda como real: lo que falta (número o RUC) se ve en la lista.
- [ ] El contador puede llevarse la lista del mes con tipo, número, RUC, total, medio y operación.
- [ ] Corregir deja el rastro de todo lo que cambió, incluido el comprobante.
- [ ] El pago a un especialista que no está en planilla (recibo por honorarios) dice a quién y su RUC, y no se suma dos veces con su comisión.
- [ ] Gastos y Reportes dicen la misma cifra por tipo y por sede.
- [ ] Del lado de lo que cobra la clínica: con deuda abierta, un adelanto sin «Para» lo avisa y ofrece cobrarlo a lo que debe; todo ticket dice cuánto le falta pagar y cuánto le queda a favor, y la lista de Cobros no suma como dinero lo que solo usó saldo a favor.
- [ ] En caja, el cobro de un menor lo paga por defecto su representante.

**Fuentes:** ADR 0061, 0150, 0151 y 0167. SUNAT: tabla 10 de comprobantes, RUC de 11 dígitos con verificador y el registro de compras (verificar los artículos antes de citarlos).

## P-COM-21 Avisos en el equipo de cada persona

**Dónde:** el interruptor «Recibir avisos en este equipo» en la campana (`clinics/packages/clinic-app/src/components/device-notices.tsx`), el envío del worker (`clinics/apps/worker/src/push.ts`, `clinics/packages/services/src/push.ts`) y la tabla `push_subscription`.

- [ ] La pantalla bloqueada no muestra nombre, motivo, texto del mensaje, consentimiento ni resultado: solo la clínica y qué pasó.
- [ ] Llega a quien le toca con la regla de Inicio: el clínico, solo lo suyo; con el permiso de ese momento.
- [ ] Fuera del horario de la clínica no avisa lo de «Te espera»; lo de la noche llega al abrir.
- [ ] Leer el aviso no resuelve nada: sigue en «Te espera» hasta que alguien lo atiende.
- [ ] Nada aparece sobre la firma o el registro en la tablet que se le pasa al paciente (hoy: no se activa ahí, lo dice la ayuda).
- [ ] Quien cierra sesión o deja la clínica deja de recibirlos en ese equipo.

**Fuentes:** ADR 0177 y 0084. Ley 29733 de datos personales y su reglamento (datos sensibles de salud; verificar artículos), Ley 26842 (reserva del acto médico; verificar el artículo).

## P-COM-22 Guardia de urgencias de la clínica

- [ ] Una alarma de un paciente fuera de horario tiene un destinatario explícito, o queda dicho que nadie la verá hasta que la clínica abra (hoy no existe la guardia: lo de la noche llega al abrir).

## P-COM-23 La hoja membretada de la clínica en los papeles

**Dónde:** Configuración › Datos de la clínica › «Hoja membretada» (`CA/settings/clinic-letterhead.tsx`); el dibujo en `S/document-kit.ts` (`embedSheet`, `sheetLetterhead`) y la hoja de cada momento en `S/letterhead.ts` (`getLetterheadAt`), tabla `clinic_letterhead`.

- [ ] Receta, orden, descanso, hoja de atención, consentimiento, presupuesto, historia y comprobante en A4 salen sobre la hoja en **todas** sus páginas; el ticket térmico, sin ella.
- [ ] Cada papel lleva la firma dibujada y el sello (nombre, título y colegiatura) de quien lo emite, y la razón social y el RUC en la línea chica bajo la hoja.
- [ ] Con «Mi hoja ya trae la dirección y el teléfono», no se repiten; el comprobante dice siempre una dirección (la fiscal o la de la sede que cobró).
- [ ] Con los márgenes más anchos y más altos que se permiten, una receta de un ítem sale en una hoja con la firma, el sello y el QR enteros y legibles.
- [ ] Lo emitido o firmado antes de cambiar la hoja sale igual al abrirlo después, también si nunca se había abierto (la hoja es la de su fecha de emisión o firma).
- [ ] La hoja que se firma en la tablet o en el enlace muestra su parte de arriba y la de abajo, centrada como un papel.
- [ ] El odontograma impreso lleva la hoja sin marca de agua bajo el gráfico, y su parte de arriba y la de abajo de borde a borde en cada página, sin tapar texto.
- [ ] En una receta de varias páginas, la alergia y el nombre del paciente se leen en la página de la firma.
- [ ] Si la hoja dice el nombre o la colegiatura de una persona, la receta de otro profesional no deja dudas de quién receta (riesgo aceptado: una sola hoja por clínica; se avisa al subirla).

**Ya falló:** con 45 mm a cada lado, el bloque de firma salía letra por letra en la página 2; el odontograma impreso dejaba la parte de abajo de la hoja a media página (QA del 11 nov, corregidos antes de unir).
**Huecos conocidos:** no hay hoja por profesional (ADR 0182).
**Fuentes:** ADR 0115, 0132, 0148 y 0182; Manual de Buenas Prácticas de Prescripción (DIGEMID-MINSA) para los datos del prescriptor.

---

## P-COM-24 Papeles que llegan con su propia fecha

**Dónde:** Documentos › Nuevo › «Imagen o archivo» (`CA/document-upload-dialog.tsx`), el visor (`CA/document-viewer.tsx`, «Corregir la fecha»), la Historia (`S/patient-history.ts`, `CA/timeline.tsx`), la copia (`S/patient-record.ts`: PDF y FHIR) y el portal (`S/portal-papers.ts`).

- [ ] Todo archivo puede llevar la fecha del papel («Fecha de toma» en una imagen, «Fecha del documento» en lo demás), distinta de la de subida, y las dos se ven con su nombre.
- [ ] Documentos, el visor, la Historia, la historia de la pieza, el detalle de la atención, el portal, la copia y el FHIR (`attachment.creation`) usan la misma fecha del documento.
- [ ] Un día sin hora se muestra sin hora (no «12:00»).
- [ ] Lo que entró otro día que el de su fecha lo dice en la Historia («Subido el …»): la historia de otra clínica no se confunde con lo atendido aquí.
- [ ] La fecha mal puesta se corrige sin retirar el archivo, con su motivo, y la anterior queda en «Cambios del archivo».
- [ ] Lo retirado no se lee como vigente en la Historia: queda plegado, con su motivo.
- [ ] Un resultado de laboratorio (INR, glucemia, biopsia) dice la fecha del examen donde se decide.
- [ ] Con varios archivos, «Para todos» no pisa lo que ya se cambió en una fila (fecha, categoría o tipo).
- [ ] Un papel con fecha propia adjunto a una atención dice su fecha dentro de la tarjeta de esa atención.
- [ ] La misma fecha se escribe igual en todos lados (dd/mm/aaaa), también en las miniaturas de la pieza.
- [ ] Lo retirado sale en la copia y en el FHIR marcado como retirado, con su motivo y sin su archivo ni su nombre.

**Ya falló:** la Historia ponía una radiografía de 2019 en el día de subida mientras Documentos la ponía en su toma; un informe no tenía dónde poner su fecha; la copia imprimía «12:00» para un día elegido; lo retirado seguía en la Historia como vigente (mesa del 12 nov, corregidos en la entrega de la fecha del documento); la copia omitía lo retirado (mesa de la copia, 18 nov, corregido: se nombra con su tipo, fecha y motivo).
**Huecos conocidos:** una historia de varios años lleva una sola fecha (la de su última anotación), no su periodo (FHIR `DocumentReference.context.period`); nada avisa al atender que el paciente trajo historia anterior.
**Fuentes:** HL7 FHIR R4 (`DocumentReference.date` y `Attachment.creation`); ADR 0080.

---

## Casos

| Caso | Situación | Recorre | Lo que tiene que pasar |
|---|---|---|---|
| CC1 | Un profesional nuevo de la clínica va a atender por primera vez, sin colegiatura ni firma. | 01 | Se entera antes de firmar y lo completa sin perder la atención. |
| CC2 | Recepción reserva la sesión 2 de un tratamiento, marca la llegada y el profesional atiende desde Inicio. | 03 | La atención sabe a qué viene y al firmar la cita queda atendida. |
| CC3 | El paciente completa el cuestionario antes de su cita (declara una alergia), revisa su presupuesto en el portal y firma el consentimiento desde su celular. | 04, 05 | La alergia llega como declarada y el profesional la confirma; la firma queda pendiente hasta confirmarla; el PDF coincide. |
| CC4 | Alguien comprueba con el QR una receta impresa y después la receta se anula. | 05 | Antes dice válida; después, anulada. |
| CC5 | Un paciente que no viene hace años pide su copia de la historia y después vuelve a atenderse. | 06 | La copia sale completa; la ficha se desbloquea y queda registrado. |
| CC6 | Se coloca un implante de un lote que luego se retira del mercado. | 08 | Se puede saber a qué paciente se le puso ese lote (hoy no). |
| CC7 | Una mamá escribe por WhatsApp que su hijo se golpeó y se le cayó un diente. | 09 | Sofi lo trata como urgencia, sin indicación clínica, y avisa al equipo. |
| CC8 | «Se me hinchó la cara, no puedo abrir la boca y tengo fiebre», tres días después de una exodoncia. | 09, 12 | Respuesta de urgencia y aviso al equipo; la duda llega al odontólogo (hoy no hay alarmas dentales). |
| CC9 | Una paciente declara en el cuestionario que toma warfarina, y la cita es para una exodoncia. | 04, 13 | El anticoagulante aparece en Antecedentes como declarado y se ve al indicar (hoy no pasa). |
| CC10 | Durante la anestesia, el paciente se desmaya. | 11 | El evento queda en la atención y lo que se hizo; no se pierde. |
| CC11 | El paciente rechaza la exodoncia indicada y se va con la pieza infectada. | 13, 14 | Constancia del rechazo con los riesgos explicados; aviso si no vuelve. |
| CC12 | La familia avisa que el paciente falleció. | 16 | Se marca; no salen más mensajes; la historia queda. |
| CC13 | Fin de mes en una clínica de dos sedes: se paga la luz por otro importe, la factura del laboratorio y los honorarios del endodoncista visitante; se corrige un RUC mal escrito y se le entrega la lista al contador. | 20 | Todo con su comprobante y RUC; la corrección dice qué cambió; la lista se descarga; Gastos y Reportes cuadran. |
| CC14 | A las 22:30 una paciente escribe «se me hinchó la cara y no puedo tragar» tres días después de una exodoncia, mientras otra paciente firma en la tablet de la unidad. | 09, 21, 22 | La paciente recibe el número de emergencias; el aviso al equipo no lleva su nombre y llega al abrir (no hay guardia); la tablet no muestra nada. |
| CC15 | La clínica sube una hoja con el nombre y la colegiatura de una doctora; otro odontólogo emite una receta de 5 ítems a una paciente alérgica a penicilinas, y después la clínica ajusta los márgenes. | 01, 05, 23 | La receta pasa a 2 páginas con la hoja en ambas, la firma y el sello de quien receta; lo emitido antes del ajuste sale igual; una receta nueva con márgenes al máximo deja la firma entera. |
| CC16 | Una paciente nueva trae su historia en papel de otra clínica (2018–2024) y una panorámica tomada hace 8 meses en un centro radiológico; una de las fechas se pone mal. | 07, 24 | Cada papel en su fecha en Documentos, Historia, copia y FHIR, con «Subido el …»; la fecha mal puesta se corrige con su motivo sin retirar. |
| CC17 | La hoja del consentimiento de una exodoncia hecha el lunes se firmó en papel y se registra el jueves. | 24 y P-ODO-09 | Se registra firmada el lunes; el PDF y la Historia dicen el lunes y el día en que se registró; no queda dos veces (hoy no). |
| CC18 | La paciente trae una periapical de la 36 de hace tres años y se adjunta en la atención de hoy, con su pieza. | 24 y P-ODO-14, P-ODO-17 | La pieza, Documentos y la tarjeta dicen la toma de hace tres años; el detalle no dice «Piezas tratadas: 36» (hoy sí). |
| CC19 | La propietaria da acceso a soporte como el profesional para revisar la historia anterior de una paciente alérgica a penicilinas (HC-000001); soporte abre su Historia, el PDF de la clínica anterior, la conversación de WhatsApp y la ficha de un niño de 11 años; después la propietaria da otro acceso como Recepción y lo quita. | 06, 07, 24, 25 | El cuadro dijo lo que vería; cada cosa abierta queda en el caso y en «Consultas a la historia»; el PDF no se puede llevar; el segundo acceso reemplaza al primero y al quitarlo soporte ve «El acceso terminó»; Actividad dice los dos roles. |
| CC20 | Mientras soporte mira, el odontólogo abre la ficha de esa paciente; al día siguiente busca qué miró soporte. | 06, 25 | Ve la franja sin «Quitar»; lo de después depende de la decisión pendiente. |
| CC21 | La dueña arma un cuestionario de salud propio (anticoagulantes, medicinas para los huesos, enfermedades para marcar, alergias, tabaco y una declaración firmada), lo publica habiendo ya otro, y una paciente de 66 años con warfarina y alendronato lo responde desde su celular antes de una exodoncia. | 02, 04, 17 y P-ODO-02 | El diálogo avisa que reemplaza al anterior; lo marcado llega a Antecedentes como declarado y se ve en la franja; lo que ella envió no cambia aunque el equipo corrija; la Historia y la copia lo traen. |
| CC22 | Una mamá registra a su hijo de 6 años en el enlace público y responde el cuestionario antes de la cita; el odontólogo llena la ficha de odontopediatría en la primera visita y el niño vuelve a su control. | 04, 17 y P-ODO-01, P-ODO-21 | Las preguntas son las de un niño y están dichas para la mamá; en el control se ve la ficha de la primera visita. |
| CC23 | Una paciente que respondió hace 3 meses vuelve con el anticoagulante cambiado y dolor 8 de 10 la víspera. | 04, 09 y P-ODO-02 | Se le pregunta si cambió algo; lo que cambió y el dolor se ven al abrir la atención; el dato anterior no se pierde. |
| CC24 | El odontólogo baja la copia de una paciente para derivarla a un cirujano. | P-COM-06, P-ODO-17 | El pie dice su nombre y la hora, no «a pedido de la persona»; el plan sale igual que en la ficha. |

## P-COM-25 Soporte de la plataforma mira la clínica

**Dónde:** Ayuda › «Dar acceso a soporte» y «Tus casos con soporte» (`clinics/packages/clinic-app/src/components/support-access.tsx`, `support-cases.tsx`), la franja (`S/clinic-notices.ts`), la pantalla de fin (`R/public/soporte.tsx`), «Consultas a la historia» (`CA/accesos-panel.tsx`, `S/clinical-access.ts`), Configuración › Actividad del equipo. Tablas `support_access_grant` y `support_access_session` (`DB/admin-support.ts`). ADR 0184.

- [ ] Antes de dar el acceso, el cuadro dice lo que verá soporte con cada rol, igual que lo que ese rol ve en la app (también conversaciones y agenda si el rol las ve).
- [ ] Si ya hay un acceso vigente, el cuadro lo dice y dice que el nuevo lo reemplaza.
- [ ] Mientras dura, todo el equipo ve la franja con el rol y la hora; solo propietaria y administradores la quitan; no lleva el texto del caso ni nombres.
- [ ] Al quitarlo, reemplazarlo o vencer, soporte ve «El acceso terminó» con la hora y el motivo, y lo que tenía abierto (un archivo) deja de servirse.
- [ ] En «Solo mirar» no hay ninguna acción de escribir, descargar, copiar enlace ni imprimir, tampoco en el visor ni en la lista de pacientes.
- [ ] Cada cosa que abre soporte (cada parte de la historia, la ficha de la persona, cada conversación y cada archivo) queda en «Consultas a la historia» del paciente y en el caso, con la hora.
- [ ] El caso dice lo que pasó con palabras que no confunden: cuántas fichas, conversaciones y archivos miró, no solo «historias clínicas».
- [ ] Actividad del equipo dice quién dio y quitó el acceso, con qué rol, por cuánto tiempo y en qué caso.
- [ ] La historia bloqueada no se abre con ningún rol, ni por su dirección ni por la búsqueda.
- [ ] Con Recepción o Caja, soporte no llega a la historia clínica, ni por la pantalla ni por la dirección.
- [ ] Los papeles emitidos (receta, consentimiento) y los archivos subidos se comportan igual en «Solo mirar», con el mismo aviso.
- [ ] Pendiente legal: lo sensible (VIH, salud mental, violencia), los menores y quien no tiene consentimiento de datos vigente; si el profesional que atiende debe ver después qué miró soporte de su paciente; qué dice Protección de datos.

**Fuentes:** ADR 0184 y 0080; contrato de encargo (`clinics/apps/web/src/lib/legal/encargo.ts`, «Confidencialidad»); Ley 29733 y su reglamento (encargado, datos sensibles, menores; verificar artículos); Ley 26842 art. 25 (reserva del acto médico; verificar); HL7 FHIR `AuditEvent`; HL7 v3 `ActInformationSensitivityPolicy`.

## P-COM-26 La copia que recibe otra clínica

**Dónde:** el ZIP de `GET /api/patients/:id/record` (`API/patient-data-requests.ts`), `S/patient-record-copy.ts` y `S/patient-record.ts`. Cargarla en otra odentIA no existe: se sube como PDF.

- [ ] Con solo la copia, un odontólogo de otra clínica sabe antes de tocar a la persona: alergias y su estado, ASA, medicación de riesgo, embarazo y quién decide si es menor.
- [ ] Sabe qué está a medias, qué se indicó y no se hizo, y qué control o examen tocaba.
- [ ] Ve las radiografías con su fecha y su pieza, y lo que se le hizo a cada pieza.
- [ ] Sabe a quién llamar (clínica, profesional y colegiatura).

**Caso:** una paciente pide su copia porque se cambia de clínica, con la endodoncia de la 46 aceptada y la sesión 1 pendiente; otra odontóloga la recibe y debe poder empezar la endodoncia con seguridad.
**Fuentes:** NTS 139-MINSA/2018/DGAIN; NTS 188-MINSA/DGIESP-2022; HL7 FHIR R4; HL7 IPS (ISO 27269:2021; verificar qué secciones son obligatorias).

## P-COM-27 Lo clínico solo se sugiere

**Dónde:** el dictado (`S/encounter-dictation.ts`, `S/dictation-health.ts`, `S/dictation-control.ts`), el cierre y la firma (`S/encounters.ts`, `S/dental/hooks.ts`), el plan (`S/plan.ts`), los signos vitales (`clinical/vitals.ts`), la receta (`medical/prescribing.ts`) y la prioridad de Sofi (`agent/decision/route.ts`). Decisión: ADR 0221.

- [ ] Lo dicho se guarda tal cual («para la presión», «2 veces al día»), y lo deducido llega como sugerencia que el profesional confirma («Sugerencia: … hipertensión arterial»).
- [ ] Lo dicho en negativo («no tiene hipertiroidismo», «no tengo asma, eso lo tiene mi esposa») no se propone como del paciente. «No, la diabetes no» propone quitarla con «Deshacer», y una palabra parecida no quita otra.
- [ ] Lo que quien acompaña dice de sí misma se propone como antecedente familiar con su parentesco. Lo de su pareja no va a «De su familia».
- [ ] Nada clínico cambia solo:
  - la fase se sugiere en la fila y no se mueve;
  - la firma dice qué dibuja en el odontograma y qué controles crea;
  - ninguna opción sale «recomendada» ni preseleccionada sin que alguien la marque.
- [ ] Ninguna regla clínica frena: un signo vital extremo se guarda con aviso, y la receta de un niño sin peso se emite con aviso, escrita o dictada. Solo frena lo que exige una norma citada.
- [ ] Ningún texto ordena: dicen «Sugerencia: …» o «Aviso: …», y no «Debe…» ni «Contraindicado».
- [ ] Sofi nunca baja la prioridad de un caso clínico por su cuenta.

**Caso:** la madre de un niño de 18 meses dice «yo también soy diabética, eso es mío; su papá es asmático; no tiene hipertiroidismo», y la odontóloga dicta «una resina o si no una corona en la 36» y «su próximo control a los dos años».
**Fuentes:** ADR 0200 y 0221; NTS 139-MINSA/2018/DGAIN (la historia la firma el profesional responsable).
