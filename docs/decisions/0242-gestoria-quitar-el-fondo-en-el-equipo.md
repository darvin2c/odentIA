# 0242. gestorIA: quitar el fondo de una foto en el equipo de la persona, solo si lo pide

- **Fecha:** 2026-11-28
- **Estado:** aceptada

## Problema

La foto sin fondo es una propuesta y la original se guarda siempre (ADR 0236, decisión 9 del lienzo
«La ficha del producto»). El servidor ya la recibe hecha (`POST photos/:id/remove-background`), pero nadie
la hacía, y la Ayuda daba a entender que la proponía la IA sola. El dueño decidió el 28 nov que se
quite solo si la persona lo pide, en su celular o su computadora.

Restricciones: el modelo de las fotos (`gpt-6-luna`) solo lee imágenes; los modelos de quitar el
fondo con mejor recorte o tienen licencia no comercial (BRIA RMBG) o son AGPL (la biblioteca de
img.ly y su ISNet); la app se publica como archivos en Cloudflare Workers, con un tope de 25 MiB por
archivo.

## Decisión y motivo

1. **En el navegador, con ONNX Runtime Web 1.31.1 (Microsoft, MIT) con WebGPU o WebAssembly y BiRefNet lite
   (MIT) exportado a 512 × 512 en media precisión** (`studioludens/birefnet-lite-512`, 98 MB, en una
   revisión fija de Hugging Face). BiRefNet es el modelo general (objetos, no solo personas) de mejor
   recorte con licencia que permite el uso comercial, y ONNX Runtime es el motor más maduro para
   correrlo. La foto no sale del equipo para recortarla; lo que se sube es la propuesta.
2. **Se baja solo al pedirlo**: el motor de WebGPU (`ort-wasm-simd-threaded.asyncify`, 29 MB) de
   jsDelivr con la misma versión fija, porque pasa el tope por archivo del hosting, y el modelo de
   Hugging Face. El modelo queda guardado en el navegador (Cache Storage) para la próxima vez.
3. **Desde el 30 nov, sin WebGPU se usa el procesador.** El mismo modelo fp16 a 512 funciona en WASM. Se avisa que tarda más y la inferencia corre en un worker para que la pantalla siga respondiendo. Si falla el recorte, se conserva la original.

Probado el 28 nov en Chromium con una placa AMD (límite de 16 buffers por shader): las exportaciones
a 1024 × 1024 (`onnx-community/BiRefNet_lite-ONNX`, fp16 y fp32) fallan en el motor de WebGPU
(«Too many storage buffers in shader: 17») y se quedan sin memoria en el de JSEP y en el
procesador (`std::bad_alloc`); la de 512 corre en el motor de WebGPU (unos 12 s la primera vez) y
da en JSEP una máscara equivocada, por eso se evita JSEP.

## Alternativas descartadas

- Un servicio de quitar fondo o el modelo de las fotos: costo por foto y la foto sale a otro
  proveedor; el dueño pidió hacerlo en el equipo.
- `@imgly/background-removal`: AGPL-3.0, incompatible con una app cerrada.
- Un modelo chico que cabe en la app (u2netp, 4,7 MB; MODNet y ormbg, hechos para personas):
  recorte pobre en calzado y productos.
- BiRefNet a 1024 × 1024: no corre en el navegador (arriba).

## Consecuencias

La primera descarga ronda los 130 MB con WebGPU y los 115 MB con WASM. Conviene usar wifi. La máscara sale a 512 px y se agranda a
la foto: el borde es algo más blando que a 1024. Dos lugares de descarga nuevos (jsDelivr y Hugging
Face) que solo entregan el motor y el modelo, nunca reciben fotos ni datos. Se revisa si aparece un
modelo de licencia libre bajo 25 MiB con buen recorte (iría con la app) o si ONNX Runtime corre el de
1024 con la memoria disponible en el navegador.

## Referencias

- `gestoria/apps/app/src/lib/background-removal.ts`, `gestoria/apps/app/src/product/photos.tsx`,
  `gestoria/apps/app/vite.config.ts` (condición `onnxruntime-web-use-extern-wasm`).
- ADR 0236 (las fotos fuera de la base; la propuesta y `media_trash`).
