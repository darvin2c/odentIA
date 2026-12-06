---
name: odentia-carga
description: Cargar todo lo de una clínica nueva desde lo que ya tiene, sin plantilla nuestra: su configuración (empresa, marca, hoja membretada, sedes, servicios de la biblioteca con su código, caja, inventario, asistente, formatos y equipo), sus pacientes (su Excel o lo que exporta su sistema) y, el día de corte, las citas que ya tenía agendadas. Pedirle los datos con la carta de bienvenida en PDF, estudiarlos, presentar el plan de carga en PDF para aprobarlo, cargarlos en producción desde la skill con aprobación y, después, el informe a la clínica en PDF, que se envía también desde la skill con aprobación y queda en la administración. Usar cuando el equipo trae los datos de una clínica que empieza o pide la carta, el documento o el mensaje para pedírselos a una clínica nueva.
---

# Cargar los datos de una clínica nueva

El motivo y los límites están en `docs/decisions/0104-cargar-los-datos-de-una-clinica-nueva.md`. Esta skill prepara los planes y, con cada aprobación, los carga en producción (`import:produccion`, más abajo). La administración guarda el registro de lo hecho.

## El proceso, cada vez que la clínica envía algo

1. **Se estudia todo lo que envió**: el correo entero, cada adjunto y los demás correos del hilo. Con eso se trabaja: no se le pregunta a quien acompaña lo que ya está ahí.
2. **Se presenta el plan de carga en PDF** (`import:clinica` para la configuración, el informe de `import:prepare` para los pacientes): lo que llegó, lo que se carga y dónde, lo que no y por qué, y lo que hay que decidir, con una recomendación. Nada se carga sin aprobación.
3. **Aprobado, se carga** con `import:produccion`: primero el ensayo, después la carga.
4. **Se presenta el informe a la clínica en PDF** (`import:informe`): lo que recibimos, lo que usamos, lo que hicimos, dónde lo ve y lo que sigue. Es informativo: no habla del contrato ni de la ley, no promete nada y no pide respuesta. El comando rechaza un texto que lo haga.
5. **Aprobado, se envía** con `import:produccion … informe-enviar`: sale por el correo de producción con el PDF adjunto, una sola vez por número de informe, y queda en la administración, ficha de la clínica › «Carga».

## Cargar en producción

Todo lo que escribe en producción lo corre la skill, con la aprobación del paso que corresponde, y desde la máquina de quien acompaña:

```bash
pnpm --filter @odentia/services import:produccion -- <orden> <slug> [<archivo>] --como <correo>
```

Corre la orden dentro del contenedor de la API por SSH (`vps`), con la base, el almacenamiento y el correo de producción (`clinics/apps/api/src/cli/carga.ts`). El archivo viaja por la conexión: no queda copia en el servidor, ni aunque se corte. Lo de pacientes sale sin nombres (la clave y la fila del archivo); con `--con-nombres`, completo, solo si hace falta. `--como` es el correo de quien carga, del personal de odentIA con rol de administración: el registro queda a su nombre. La respuesta es JSON; un error sale con su motivo.

| Orden | Qué hace | Escribe |
|---|---|---|
| `ensayo <slug> <clinica.json>` | Lo que haría la carga de la configuración, área por área | No |
| `cargar <slug> <clinica.json>` | La carga y el correo de las invitaciones | Sí |
| `pacientes-ensayo <slug> <plan.json>` | Lo que haría la carga de pacientes, y quién ya estaba | No |
| `pacientes-cargar <slug> <plan.json>` | La carga entera, por tandas; repetirla no duplica | Sí |
| `citas-ensayo <slug> <citas.json>` | Lo que haría la carga de las citas: cuáles entran, esperan, ya pasaron o no caben, y a cuántos pacientes les llegará el recordatorio y por dónde | No |
| `citas-cargar <slug> <citas.json>` | La carga de las citas, por tandas, sin el aviso de «reservada» (los recordatorios, los de siempre); repetirla no duplica | Sí |
| `informe-ver <slug> <informe.json>` | A quién va, el asunto, las hojas y si ese número ya salió | No |
| `informe-enviar <slug> <informe.json>` | El informe con su PDF, una sola vez; el PDF queda guardado | Sí |
| `informe-registrar <slug> <informe.json> --enviado-el <AAAA-MM-DD>` | Deja en el registro un informe que salió por otra vía, sin enviarlo | Sí |
| `informe-salio <slug> <número>` | Cierra como enviado un informe que quedó «enviándose» o «no se sabe si salió», después de comprobar en Zoho que salió; no lo reenvía | Sí |
| `registro <slug>` | Las cargas y los informes de la clínica | No |

Lo que se hizo queda en la administración, ficha de la clínica › «Carga»: cada carga con sus cifras y quién la hizo, y cada informe con «Ver el PDF». Esa pestaña solo lee: no carga ni envía.


## No hace falta una plantilla nuestra

Se usa lo que la clínica ya tiene: su Excel o la exportación de su sistema. El mapa de columnas se adapta al archivo, no al revés. Pedirle que copie sus datos a otro formato le da trabajo y mete errores.

| Sirve tal cual | Hay que hacer algo antes | Todavía no se puede |
|---|---|---|
| Excel `.xlsx`, aunque tenga varias hojas, un título o la fecha arriba de los encabezados | Excel antiguo `.xls`: abrirlo y guardarlo como `.xlsx` | PDF, fotos, fichas en papel o un reporte impreso |
| CSV de Excel o de otro sistema (`,` `;` o tabulador; UTF-8 o Windows-1252) | Una hoja con varios bloques o tablas: copiar la tabla de pacientes a una hoja sola | Un archivo que no tiene una fila por persona (fichas una debajo de otra) |
| Reportes con la misma persona en varias filas (una por cita o tratamiento): se toma una vez | Nombre, documento y teléfono en hojas separadas: pedir la lista que los junta | Saldos e historia anterior: por ahora no se cargan |

Lo mínimo para cargar a alguien es su nombre. Lo demás se carga si viene y, si falta, queda en «Faltan datos».

## Qué pedir y en qué orden

Primero va lo que otra cosa necesita: una cita necesita al profesional y la sede. Lo que cambia cada día (citas, saldos) se pide al final, el día de corte, para que no llegue viejo. En la primera llamada se hace un inventario corto: qué sistema usan (o Excel, o cuaderno) y si pueden exportar pacientes, citas y saldos. Con eso se sabe qué pedir, sin que manden todo por si acaso.

| Etapa | Qué se pide | Cuándo | Cómo se carga |
|---|---|---|---|
| 1 · La clínica | Todo lo que se configura, por área: empresa (razón social, RUC, dirección fiscal, logo, teléfono de urgencias, monedas); sedes y unidades dentales o consultorios; equipo (rol, título, especialidad, colegiatura) y horarios y ausencias de cada profesional; servicios y precios, especialidades y promociones; inventario y proveedores; caja (medios de pago, gastos fijos, comisiones, ticket y vigencia del presupuesto); lo que el asistente responde a los pacientes y sus formatos propios; canales | Semana del alta, en la carta | Con esta skill (`import:clinica`, abajo) y «Cargar datos» › «Configuración de la clínica». Lo de cada profesional (perfil, horario, comisión) se carga con el mismo plan cuando esa persona ya es parte de la clínica. Los canales se conectan con ella, nunca con contraseñas por correo |
| 2 · Pacientes | La lista de pacientes tal como la tienen, con los apoderados de los menores | Semana del alta, en la carta | Con esta skill |
| 3 · Día de corte | Citas de las próximas 2 a 4 semanas (fecha, hora, paciente con su número de historia o documento, profesional, sede y motivo); saldos y deudas a esa fecha | La víspera de empezar a agendar en odentIA | Con esta skill (`import:citas` e `import:balances`, abajo), después de los pacientes y de la configuración |
| 4 · Después | Historia anterior en PDF o fotos, con el número de historia o el DNI en el nombre o en una lista; alergias y antecedentes; radiografías y documentos; tratamientos en curso y presupuestos | Sin apuro | Todavía no |

Mientras la etapa 4 no tenga carga, solo se pregunta si se puede exportar; no se piden esos archivos.

## La carta de bienvenida

Los datos de las etapas 1 y 2 se piden con una carta en PDF con la marca del producto de la clínica (odentIA o latidIA) y su titular, SALLCA GROUP E.I.R.L. La idea es cargar todo lo que se pueda. Es una carta formal, que trata de usted a quien la recibe.
- **La primera hoja:** fecha, destinatario, asunto y «De nuestra consideración:». Después, los próximos pasos: entrar y aceptar el contrato de encargo, enviar a soporte en un solo correo los datos de la clínica y la lista de pacientes, y la reunión de implementación. Luego, el tratamiento de su información, incluido que el correo se borra, como máximo, a los 30 días. Cierra con la despedida y la firma de quien acompaña.
- **Desde la segunda hoja:** el anexo con todo lo que se puede cargar, por área (empresa, sedes, equipo y horarios, servicios, inventario y proveedores, caja y gastos, atención a sus pacientes, canales) y, al final, la lista de pacientes, para que lo reúnan.
- **El pie de cada hoja** es del remitente (la marca, su web y su titular), nunca de la clínica. El texto vive en `clinics/packages/services/src/clinic-import-letter.ts`; no se escribe otro a mano.

La carta es para clínicas de Perú: pide el RUC y la colegiatura. Le pide aceptar la invitación que le llegó al correo: se entrega cuando la clínica ya está creada en la administración (alta asistida) y su invitación salió. Si todavía no, dilo al entregarla.

Cuando la pidan, pregunta en un solo mensaje lo que falte de esto (lo que ya se dijo en la conversación no se vuelve a preguntar):

- **La clínica:** su nombre, como lo conocen sus pacientes. El producto se deduce de si es dental o médica y se dice, sin preguntarlo; sin saberlo, odentIA.
- **A quién va:** su nombre, como lo escribe ella, y su cargo si lo dicen («Dra. Ana Pérez, directora»). El cargo no se inventa: sin él, solo el nombre.
- **Quién acompaña el alta**, que firma la carta: nombre, cargo, correo de odentia32.com (o latidia72.com) y, si quiere, celular. Es el contacto para dudas, nunca para recibir la lista. Sin cargo, la firma lleva solo el nombre y la marca.
- **Hasta cuándo** enviar los datos y la lista. Sugiere una fecha: unos días hábiles después de la carta.
- **Si ya se sabe qué usa la clínica** para sus pacientes. Si no, la carta se lo pregunta (`askCurrentSystem`).

Escribe `carta.json` en la carpeta privada de la clínica, fuera del repositorio (`~/odentia-cargas/<clinica>/`, con el nombre de la clínica en minúsculas y guiones), y genera el PDF, que queda junto a él. `date` se pone solo para fechar la carta otro día que hoy:

```bash
pnpm --filter @odentia/services import:carta -- <carpeta>/carta.json
```

```jsonc
{
  "product": "dental",                   // o "medical" (latidIA)
  "clinic": "Clínica Dental Sonrisa",
  "to": "Dra. Ana Pérez, directora",
  "companion": { "name": "Carlos Ruiz", "role": "Implementación", "email": "carlos@odentia32.com", "phone": "987 654 321" },
  "deadline": "2026-11-13",              // AAAA-MM-DD
  "askCurrentSystem": true,              // false si ya se sabe qué usa
  "date": "2026-11-09"                   // opcional: sin él, hoy en Lima
}
```

El buzón es `soporte@odentia32.com` o, en latidIA, `soporte@latidia72.com`; otro, solo con `inbox`. Antes de la primera carta de latidIA, comprueba que `soporte@latidia72.com` recibe correo.

El comando dice cuántas páginas salió: tres como máximo, y si pasan, falla. `hojasDeLaCarta` tiene que ser 1: la carta con su firma en la primera hoja y el anexo desde la segunda. Mira el PDF antes de entregarlo y da su ruta a quien acompaña el alta: lo envía la persona, no Claude. Si la clínica igual manda sus datos a quien la acompaña o por WhatsApp, se reenvía a soporte, se borra de ahí ese mismo día y sigue el mismo plazo.

## Antes de empezar

- La clínica ya existe (alta asistida) y tiene su país. El plan se prepara con ese país.
- La lista llega por correo a soporte. Antes de abrir el adjunto, la clínica tiene que haber aceptado el contrato de encargo vigente, desde la versión 2026-11-12, la que nombra a los proveedores de la carga: odentIA se lo pide a la propietaria al entrar y no la deja seguir sin él. Que haya aceptado la invitación no basta, y la administración todavía no muestra el contrato: confírmalo con ella. Si no lo aceptó, no se abre: se le recuerda entrar.
- En la administración, alguien de Administración marca el adjunto como «Es la carga de datos» desde Hoy (Kairós pregunta «¿Es la carga de datos?» por un Excel, CSV o Word que llega) o desde la ficha › Documentos. Los 30 días que promete la carta corren desde que llegó el correo, no desde que se marca: lo marcado se borra solo ese día, con el texto de su correo, y lo marcado después de los 30 días se borra al marcarlo. Lo que nadie marca no se borra. La marca no se deshace.
- Los archivos van en una carpeta privada fuera del repositorio (por ejemplo `~/odentia-cargas/<clinica>/`). Nunca se suben al repositorio ni se pegan en el chat.
- El mapa se escribe con `import:peek` (las hojas y la forma de cada columna): no hace falta leer filas de personas. Lo dudoso se revisa con la persona sobre el `informe.md`.
- Lo que promete el contrato de encargo (cláusula 3) se cumple aquí: los archivos se usan solo para la carga y se eliminan, con el correo y sus copias, al terminar o, a más tardar, a los 30 días de recibidos. Claude trabaja con los comandos, que no muestran nombres ni números; no hace falta pegarle la lista. Si `import:peek` dice `headerFound: false`, la persona mira el archivo y da la fila con `--header`. Los proveedores de la carga (el correo de soporte y Claude) están en `clinics/packages/auth/src/data-processors.ts`; uno nuevo se suma ahí y se avisa a las clínicas con la antelación del contrato.

## Pasos

Los comandos se escriben desde la raíz del repositorio, con el archivo primero; las rutas pueden ser relativas a esa carpeta o absolutas.

1. **Ver el archivo:**
   ```bash
   pnpm --filter @odentia/services import:peek -- <carpeta>/pacientes.xlsx
   ```
   - De un Excel dice sus hojas. Para ver otra hoja que no sea la primera, agrega `--sheet "<hoja>"`.
   - Dice en qué fila encontró los encabezados. Si se equivoca, indica la correcta con `--header <fila>`.
   - De cada columna dice cuántas celdas tienen algo, cuántos valores distintos hay y sus formas (`99/99/9999`, `Aa Aa`). Los valores solo aparecen cuando se repiten mucho (sexo, tipo de documento).
2. **Escribir `mapa.json`** junto al archivo. Hay un ejemplo en `ejemplo/mapa.json` y la referencia está más abajo.
   - Elige `dateFormat` por la forma de las fechas. Si el primer número pasa de 12 en alguna fila, es `DD/MM/YYYY`. Si no se puede saber, pregunta.
   - Una fecha con forma `99999` es una fecha de Excel y se lee sola.
3. **Preparar el plan:**
   ```bash
   pnpm --filter @odentia/services import:prepare -- <carpeta>/mapa.json --today AAAA-MM-DD
   ```
   Escribe `plan.json` e `informe.md` junto al mapa y resume en pantalla lo que entra, lo que queda fuera y lo que hay que revisar, sin datos de personas. Si el mapa nombra una columna que el archivo no tiene, lo dice antes de leer nada.
4. **Revisar con la persona**, motivo por motivo:
   - Un motivo que se repite en muchas filas casi siempre es del mapa: un valor de sexo o de tipo de documento sin nombrar, o el formato de fecha. Corrige el mapa, no las filas.
   - Lo de una fila se decide en `overrides`, por clave:
     - `skip` la deja fuera, con un motivo;
     - `set` corrige un dato ya en su forma final: fecha `AAAA-MM-DD`, tipo de documento en código y teléfono con `+`; con `null` lo quita (`"phone": null` carga la fila sin ese teléfono);
     - `guardian` dice quién habla por ella; con `null`, que nadie habla por ella aunque el archivo traiga a alguien.
   - **Lo parecido lo decide la persona, nunca la skill.** Mismo nombre, mismo teléfono o la madre repetida sin documento: pregunta. Si son la misma persona, una queda fuera con `skip` o el niño apunta a la misma madre con `guardian`.
   - Un fijo sin código de país no se puede usar. Pregunta si se carga sin ese teléfono (`invalidPhones: "omitir"`).
5. **Repetir los pasos 3 y 4** hasta que lo que queda fuera y los errores sean solo lo que la clínica acepta dejar fuera.
6. **Cargar en producción**, con la aprobación del plan:
   - `pacientes-ensayo` primero: además de lo del plan, dice quién ya estaba en la clínica.
   - Después `pacientes-cargar`. Si se corta, se corre otra vez: lo ya cargado no se duplica.
7. **Comprobar la carga**, antes de borrar nada:
   - **Las cifras cuadran**, con el informe y el ensayo:
     - creadas + ya estaban + no entraron = las personas del plan, que son los pacientes más quienes hablan por ellos (una madre que no es paciente también se crea);
     - pacientes del plan + lo que quedó fuera al preparar (incluida la persona repetida que se tomó una vez) = las filas del archivo.

     Si no cuadra, no se borra nada hasta saber por qué.
   - **Volver a ensayar** (`pacientes-ensayo`) con el mismo plan: todo sale como ya cargado y nada como nuevo. Lo que sale como nuevo no entró.
   - **Lo que no entró** sale en la respuesta de la carga con su motivo. Se resuelve con la clínica o queda anotado como fuera.
   - **Una muestra a mano**, comparada con el archivo: unas diez fichas elegidas a propósito. Entre ellas, un menor con quien habla por él, un DNI al que se le devolvió el cero, una celda con dos teléfonos, una persona repetida en el archivo y la última fila. Se revisan con la propietaria en la reunión de alta, mirando su pantalla: ni la administración ni el acceso de soporte abren pacientes.
   - **«Faltan datos»** en Personas: los que entraron incompletos, para completarlos con la clínica.
   - **Los datos de la clínica** (sedes, unidades dentales, equipo, servicios y precios) se repasan pantalla por pantalla en la reunión de alta, contra lo que envió.
8. **Al terminar**, borra los archivos de la clínica, `mapa.json` (sus `overrides` llevan datos de personas), `plan.json` e `informe.md`, `citas.mapa.json` y `citas.json`, la conversación de Claude Code de esa carga (su archivo en `projects/` de la carpeta de configuración de Claude Code), y en el buzón de soporte el correo con su adjunto, también de la papelera. Si la carga se demora, se borra igual a los 30 días de recibido y se vuelve a pedir la lista: lo promete el contrato de encargo. Kairós avisa antes (a los 2 días de marcarlo, «Cargar los datos de…», y urgente 5 días antes de borrarse) y, si se borró sin cargar, prepara el mensaje para pedirla otra vez, que envía una persona. Informa las cifras: cuántas personas se crearon, cuántas ya estaban, cuántas no entraron y por qué.

## Las citas del día de corte

La víspera de empezar a agendar en odentIA, con los pacientes y la configuración ya cargados, se pide la agenda que exporta su sistema: las citas desde ese día. Lo de antes del corte ya pasó en el sistema anterior y no se carga.

1. **Ver el archivo** con `import:peek`, como el de pacientes.
2. **Escribir `citas.mapa.json`** junto al archivo:
   ```jsonc
   {
     "kind": "citas",
     "countryCode": "PE",
     "cutoff": "2026-12-01",              // el día de corte: lo de antes no se carga
     "files": [{
       "path": "agenda.xlsx",
       "key": "N° cita",                  // la clave de cada cita en su sistema: sin ella, otra exportación con otra hora entra como cita nueva
       "patientKeyPrefix": "",            // el mismo keyPrefix que llevó su número de historia al cargar pacientes
       "columns": {
         "patientKey": "N° HC",           // o patientDocType y patientDocNumber
         "date": "Fecha", "time": "Hora", // o la fecha con la hora en una columna
         "end": "Fin",                    // o duration, en minutos
         "professional": "Doctor", "branch": "Sede", "room": "Unidad",
         "service": "Tratamiento", "reason": "Motivo", "status": "Estado"
       },
       "defaults": { "branch": "Sede Miraflores", "durationMin": 30 },
       "professionals": { "Dr. Paredes": "luis@clinica.pe" },   // como lo escribe el archivo → su correo en odentIA
       "branches": { "Centro": "Sede Miraflores" },             // sin entrada, el mismo nombre
       "statusValues": { "confirmada": ["Conf."], "fuera": ["Reprogramar"] },
       "dateFormat": "DD/MM/YYYY"
     }],
     "overrides": { "c-1a2b3c": { "skip": "La clínica la canceló por teléfono" } }
   }
   ```
3. **Preparar** con `pnpm --filter @odentia/services import:citas -- <carpeta>/citas.mapa.json`. Escribe `citas.json` y resume, sin datos de pacientes: cuántas entran, de qué días, quién atiende (con su correo o sin él) y lo que queda fuera con su motivo (cancelada o atendida, antes del corte, sin hora, quien atiende sin su correo en el mapa).
4. **Ensayar en producción** con `citas-ensayo`, fuera del horario de atención: mientras corre, la agenda de esos profesionales espera (unos 30 segundos por cada 1 000 citas). Por cita, dice:
   - `nueva`: entra.
   - `espera`: quien atiende todavía no aceptó su invitación. Dice cuándo vence y su primera cita. Cuando acepte: primero se vuelve a cargar la configuración (`cargar` con el mismo `clinica.json`), que le pone su horario, y después se repite este plan; sin su horario, sus citas salen `error` por estar fuera de horario. Si la invitación venció, esa misma carga de la configuración la reenvía.
   - `ya_paso`: su hora ya pasó.
   - `ya_esta`: la clínica ya la registró a mano.
   - `decide`: lo decide una persona con la clínica, en la agenda de odentIA. Pasa cuando el mismo paciente ya tiene otra cita ese día con quien atiende; cuando la clínica ya movió, cerró o borró la que se cargó; cuando cambió de sede o de paciente en el archivo, o cuando una cita cargada ya no viene en el archivo. Si la cancelaron en su sistema anterior, se cancela en odentIA: si no, sigue en pie y recibe sus recordatorios.
   - `error`: no cabe en el horario, choca con otra cita, el paciente no está cargado o la sede o la unidad no existen. Se corrige en la configuración o en el mapa, no forzando la agenda.

   También dice a cuántos pacientes les llegarán los recordatorios de siempre y por dónde (WhatsApp o correo), con lo que la clínica tiene encendido hoy: `ninguno` es que hoy no les llegaría (sin canal, sin permiso o con «Recordar la cita» o los agentes apagados), y puede cambiar cuando los encienda. **Eso va en el plan que aprueba la clínica**, con su número: «Hoy recibirían los recordatorios de siempre N pacientes por WhatsApp y M por correo».
5. **Cargar** con `citas-cargar`, aprobado el plan. No avisa «tu cita quedó reservada», no mueve oportunidades ni pasa por encima del horario o de otra cita. Repetirla no duplica. Si la cita cambió en el archivo, se mueve sin avisar, salvo que la clínica ya la haya tocado: entonces sale `decide`.
6. **Comprobar:** volver a ensayar da `cargada` en todo lo que entró; lo demás repite su motivo (`espera`, `ya_paso`, `ya_esta`, `decide`, `error`). En la agenda, la cita dice «Salió de: Tu sistema anterior» y su motivo.

## Los saldos del día de corte

Entra el **neto** por persona, moneda y sede: lo que debe o lo que tiene a favor. Nunca el historial de pagos. Se piden la víspera, junto con el **total que el sistema anterior dice** que le deben y que tiene a favor, por moneda.

1. `pnpm --filter @odentia/services import:balances -- <balances.mapa.json>` escribe `balances.json` y muestra el cuadre.
2. `balances-preview <slug> balances.json` con `import:produccion`: no guarda nada.
3. El plan para la clínica dice, por moneda y sin sumar monedas: lo que entra, lo que queda fuera con su motivo, el total del sistema anterior, y cuántas personas salen desde el primer día en «más de 30 días» y en el cobro pendiente. La clínica lo aprueba.
4. `balances-apply <slug> balances.json`: entran todos o ninguno; con una fila que no pueda entrar no carga nada. No envía mensajes.

```json
{
  "kind": "balances",
  "countryCode": "PE",
  "cutoff": "2026-11-29",
  "files": [
    {
      "path": "saldos.xlsx",
      "columns": { "patientKey": "N° HC", "debt": "Debe", "credit": "A favor", "since": "Desde", "currency": "Moneda", "branch": "Sede" },
      "defaults": { "branch": "Miraflores", "currency": "PEN" },
      "currencies": { "S/": "PEN", "US$": "USD" },
      "decimalSeparator": ".",
      "dateFormat": "DD/MM/YYYY"
    }
  ],
  "control": [{ "currency": "PEN", "debt": 12700, "credit": 500 }]
}
```

- Con una sola columna de saldo: `"balance"` y `"balanceSign": "positive_is_debt"` o `"positive_is_credit"`. Pregúntalo; no se adivina.
- `since` es desde cuándo lo debe; si el archivo no la trae, se usa el día de corte y se le dice a la clínica.
- **Si no cuadra con `control`, no se carga.** Se revisa con la clínica qué fila está mal; no se cambia el total para que cuadre.
- `decide`: ya se cargó y en la clínica ya se cobró, se usó o se corrigió, o ya tiene un saldo anterior con otra clave, o desapareció del archivo. Lo resuelve una persona en la cuenta (Ayuda: «¿Cómo corrijo un saldo anterior que vino mal?»).
- Un adelanto que era «para» un tratamiento entra como saldo a favor general: dilo en el plan para que la clínica lo anote.
- El saldo anterior va sin impuesto.

## La configuración de la clínica

Se escribe `clinica.fuente.json` en la carpeta privada de la clínica con lo que envió, y el comando arma el plan y su PDF:

```bash
pnpm --filter @odentia/services import:clinica -- <carpeta>/clinica.fuente.json --numero 1
```

Deja `clinica.json` (el plan, con el logo y la hoja dentro) y `plan-de-carga-<n>.pdf`. Falla, antes de llegar a producción, si un servicio no está en la biblioteca o no tiene el código obligatorio del país, si la dirección de una sede no es válida para el país (en el Perú el departamento va como código, `PE-LMA` para Lima Metropolitana, con el distrito en `city` y la provincia en `district`) o si algo cobra en una moneda que la clínica no tiene (otra moneda va en `identity.secondCurrency` con su `exchangeRate`). El formato es `clinicSetupPlanSchema` (`clinics/packages/services/src/clinic-setup-plan.ts`); en la fuente, el logo y la hoja van como `{ "path": "mejoradas/logo.png" }` y se agrega `review` (lo que llegó, las imágenes, lo que no se carga y lo que hay que decidir), que solo va al PDF.

- **Servicios: de la biblioteca** (`template`, la clave de `clinics/packages/db/seeds/biblioteca*.csv`), con el nombre que usa la clínica en `name`. Su código oficial sale de la biblioteca y va en el plan. Un servicio que la biblioteca no tiene es una **excepción**: lleva `name`, `specialty` (una de la clínica), `scope` y `officialCode`, y el plan lo dice. «Desde $700» es `priceDisclosure: "desde"` con el mínimo, no el nombre. Una moneda que no es la de la clínica necesita `identity.secondCurrency`.
- **Imágenes: se revisan y se mejoran si hace falta**, y el plan dice qué se hizo con cada una. El logo en JPG con fondo blanco pasa a PNG transparente. La hoja membretada va como imagen A4 sin el bloque de contacto (razón social, RUC, dirección, teléfono, nombre y colegiatura de una persona): cada papel los pone desde Configuración y lleva la firma de quien lo emite. Al cargar, el servidor la mide como el navegador.
- **Medios de pago** con su tipo: `10` efectivo, `48` tarjeta, `30` transferencia, `68` billetera (Yape, Plin). Los del país ya existen: no se duplican.
- **Gastos fijos** con su `key`: volver a cargar no los anota dos veces. Sin día de pago en lo que envió, se propone en «Para decidir».
- **Asistente**: las de «Lo que solo tú sabes» por su `basicKey` (`KNOWLEDGE_BASICS`); se cargan publicadas.
- **Equipo**: la propietaria ya está invitada desde el alta; a los demás la carga los invita (les llega un correo). Horarios con `weekday` 0 domingo … 6 sábado.
- **Formatos propios** (consentimientos y formularios): se cargan en borrador; la clínica los revisa y los publica. Un formulario es del equipo (`respondent` no va, o `staff`). La hoja que la clínica le daba al paciente antes de la cita (a qué viene, si le duele, su salud, sus medicinas) no se carga como formulario: va en «Preguntas al paciente», con «Antes de cada cita», y se dice en `review`; si una pregunta suya no está ahí, se anota en «Para decidir». Un formulario con `respondent: "portal"` no se carga: el ensayo lo marca. Un formulario «ya está» si su título completo es el mismo: volver a cargar no lo repite, tampoco si el título va dos veces en el plan. Dos formularios distintos pueden empezar igual; cada uno lleva su título completo, como lo usa la clínica.
- **`slug`**: la dirección de la clínica en odentIA («dra-marialicia-calderon»). La carga no acepta el plan en otra clínica.

Con `import:produccion`: `ensayo` dice, área por área, qué se crea, qué se actualiza, qué ya está igual, qué espera a una persona y qué no entra y por qué; `cargar` lo guarda y envía las invitaciones. Con la primera sede, la clínica se enciende como en su alta. Cuando una persona del equipo acepta su invitación, se vuelve a ensayar y a cargar el mismo plan.

## El informe a la clínica

Se escribe `informe-<n>.json` (formato `progressReportSchema`, `clinics/packages/services/src/clinic-progress-report.ts`) solo con lo hecho y comprobado, y se arma el PDF para revisarlo:

```bash
pnpm --filter @odentia/services import:informe -- <carpeta>/informe-2.json --plan <carpeta>/clinica.json
```

Va a alguien del equipo de la clínica o con su invitación, y responde a quien acompaña, con su correo de odentia32.com (o del producto). Después de cargar la configuración, `--plan` escribe en el informe el detalle de lo que se cargó (`sections`): la empresa con su RUC, cada sede, cada servicio con su código y su precio, cada gasto, cada medio de pago y lo que responde el asistente. Ese detalle sale del plan cargado, no se escribe a mano, y reemplaza la tabla «Lo que usamos». Sin datos de pacientes (solo cifras), sin documentos ni teléfonos, sin promesas. Los números de la propia clínica (su RUC, su teléfono de urgencias y el de su sede) sí van, en el detalle. Aprobado, `informe-ver` dice a quién va y si ese número ya salió, e `informe-enviar` lo envía desde el servidor (desde la máquina de quien acompaña, el correo de producción no conecta). El mismo número no sale dos veces, y el PDF tal como salió queda en la administración, ficha de la clínica › «Carga». Un informe que salió por otra vía se registra con `informe-registrar`, sin enviarlo. «Salió» es que el correo lo aceptó: si rebota, el aviso llega al buzón de soporte; no se sabe si lo abrió.

## El mapa

```jsonc
{
  "countryCode": "PE",                 // el país de la clínica
  "files": [{
    "path": "pacientes.xlsx",          // .xlsx o .csv, relativo al mapa
    "sheet": "Pacientes",              // la hoja de un Excel; sin ella, la primera
    "headerRow": 4,                    // opcional: sin ella, la primera fila que trae todas las columnas del mapa
    "key": "N° HC",                    // clave estable; sin ella, una huella de nombre, nacimiento y documento
    "keyPrefix": "sede2-",             // solo si dos archivos repiten números de historia
    "delimiter": ";",                  // solo CSV, opcional: se deduce
    "columns": {
      "givenNames": "Nombres", "familyName": ["Apellido paterno", "Apellido materno"],
      "fullName": "Paciente",          // solo si no hay nombres y apellidos aparte: no se separa
      "docType": "Tipo", "docNumber": "DNI", "birthDate": "F. Nac", "sex": "Sexo",
      "phone": "Celular", "email": "Correo", "address": "Dirección",
      "guardianName": "Apoderado",     // o guardianGivenNames y guardianFamilyName, si vienen aparte
      "guardianDocType": "Tipo doc. apoderado", "guardianDocNumber": "DNI apoderado",
      "guardianKinship": "Parentesco", "guardianPhone": "Cel. apoderado"
    },
    "defaults": { "docType": "DNI", "guardianDocType": "DNI" },
    "dateFormat": "DD/MM/YYYY",        // o MM/DD/YYYY, YYYY-MM-DD
    "sexValues": { "M": ["Varón"], "F": ["Dama"] },      // además de M, F, Masculino, Femenino…
    "docTypeValues": { "CE": ["Carnet Ext."] },          // además de DNI, CE, C.E., Pasaporte…
    "invalidPhones": "error"           // o "omitir": carga la fila sin ese teléfono
  }],
  "overrides": {
    "1043": { "set": { "birthDate": "1985-12-12" } },
    "1050": { "skip": "Es paciente de otra clínica" },
    "1051": { "guardian": { "key": "1043" } },
    "1052": { "set": { "phone": null }, "guardian": null }
  }
}
```

Lo que el preparador hace solo y deja dicho en el informe:
- Los nombres escritos todo en mayúsculas pasan a mayúscula inicial.
- Al DNI de 7 cifras le devuelve el cero de adelante que quita Excel.
- De una celda con varios teléfonos toma el primero que se puede usar.
- Si quien habla por un niño tiene el documento de un paciente del archivo, usa esa misma ficha.
- A la misma persona repetida en varias filas (misma clave, mismo nombre y nada que se contradiga) la toma una vez y completa lo vacío con las demás filas.
- Cada fila se nombra con su número en el archivo, para encontrarla en el Excel.

## Lo que no hace

No carga historia anterior ni el historial de pagos. Las citas, solo las del día de corte en adelante, sin avisar ni pasar por encima del horario. No toca a quien ya está en la clínica con su documento. No envía mensajes ni enciende agentes: las citas cargadas solo reciben el recordatorio de siempre, el que la clínica aprobó en el plan. No une personas por su teléfono o su nombre.
