---
status: accepted
date: 2026-11-30
---

# gestorIA Reparto abre al instante con lo guardado y dice su versión

## Contexto y problema

La app esperaba tres respuestas del servidor, una tras otra y sin límite de tiempo, antes de mostrar
algo: con poca señal tardaba mucho en abrir. Y tras una actualización por aire (ADR 0250) seguía
diciendo «Versión 2»: no se sabía si había llegado. El dueño pidió que abra rapidísimo, guardando la
lista de pedidos en el celular de forma segura, y que la versión sea mayor.menor.fix.

## Decisión

- La app guarda quién entró y la lista del día, y al abrir las muestra sin esperar. La lista se
  reemplaza con la del servidor en cuanto llega y mientras tanto se dice de qué hora es. La regla
  anterior («la lista del día no se guarda en el celular») deja de valer.
- Lo guardado lleva datos de clientas, así que va cifrado con AES-256-GCM (NIST SP 800-38D, con
  `@noble/ciphers`) en la carpeta privada de la app, sin copias de Android. La llave, al azar, queda
  en `expo-secure-store` (Android Keystore). Cada archivo está atado a su cuenta.
- Se borra, con su llave, al cerrar sesión, al cambiar de cuenta y cuando la cuenta ya no responde
  por esa sesión; la lista, además, al cambiar de día y al dejar una tienda.
- Antes de pedir cualquier permiso de gestorIA se comprueba que la sesión sigue siendo de esa
  cuenta. La ubicación se decide solo con la lista del servidor.
- Las consultas tienen límite de espera (20 s; 90 s con foto).
- La versión es mayor.menor.fix (SemVer) en `app-version.json`: el mayor es el número del APK.
  Viaja en el manifiesto firmado y la publicación se detiene si no es mayor que la anterior.

## Consecuencias

- Abrir no depende de la señal. Lo que se ve puede estar atrasado unos segundos; lo que se marca lo
  sigue validando el servidor.
- Quien tenga el celular desbloqueado y la app abierta ve la lista de hoy aunque no haya señal.
- Cada publicación por aire exige subir el número antes.
