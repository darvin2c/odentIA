# 0250 · gestorIA Reparto se actualiza por aire desde GitHub, con firma propia

Fecha: 2026-11-29 · Estado: aceptada · Decisión del dueño (complementa a
[0249](0249-gestoria-reparto-es-una-app-android.md))

## Problema

Cada cambio de pantallas, textos o lógica de Reparto obliga al repartidor a bajar e instalar un APK
nuevo con «Actualizar». Casi todos esos cambios son solo JavaScript.

## Decisión y motivo

- **`expo-updates` con un servidor propio** que habla su protocolo 1. Lo firmado se guarda en la
  publicación `reparto-updates` de este repositorio, que es público: el flujo de GitHub la sube con
  su propio permiso, sin una llave del bucket. La API solo contesta «¿hay algo nuevo?» leyendo el
  puntero de esa publicación, y el celular baja los archivos de ahí. Sin EAS Update ni servicios de
  Expo. Primero se pensó en el bucket privado, junto al APK; el dueño prefirió GitHub porque no pide
  poner ninguna llave y GitHub no guarda acceso de escritura al bucket de producción. Lo que queda
  a la vista ya es público: el código del repositorio.
- **Firma de código obligatoria**: el APK trae el certificado (`updates-certificate.pem`) y rechaza
  todo manifiesto que no esté firmado con su llave. La llave privada vive solo en el secreto
  `REPARTO_UPDATES_PRIVATE_KEY` del entorno `android-distribution`; la API nunca la tiene y sirve los
  bytes firmados tal cual. Si GitHub no responde, la app abre con lo que tiene. El manifiesto firmado lleva la huella SHA-256 de cada archivo, que el
  celular comprueba.
- **Base nativa por huella** (`runtimeVersion` con la política `fingerprint`, sin el número de
  versión): un cambio de módulos, permisos o plugins da otra huella, y la API solo manda JavaScript
  publicado para esa misma. Publicar se detiene si la huella de `main` no es la del APK que hoy se
  descarga: eso sigue yendo por el APK completo y «Actualizar».
- **En silencio y al volver a abrir**: se baja sola al abrir la app y corre la próxima vez que se
  abre, nunca a media entrega. Si no arranca, `expo-updates` vuelve sola a la anterior (lo prueba
  el recorrido del emulador).

## Alternativas descartadas

- EAS Update: cuenta y servicio de Expo, descartado por el dueño.
- Solo el APK completo: cada cambio de texto pide una instalación al repartidor.
- Sin firma, confiando en HTTPS: quien tome la API, GitHub o la red podría mandar código al celular.
- El bucket privado: pedía dar a GitHub una llave de escritura del bucket de producción.
