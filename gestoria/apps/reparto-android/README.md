# Publicar gestorIA Reparto en Android

## La prueba en GitHub

El flujo **APK de prueba de Reparto** compila **Reparto de prueba** contra un servidor de ensayo y lo recorre en un emulador. No publica el APK ni lo guarda, y ese archivo no sirve para un celular. Publicar es siempre un paso del dueño (abajo).

## Publicar la versión para los repartidores

Estos pasos los hace el dueño con **soporte@gestoria24.com**.

1. Crea la cuenta en Expo y el proyecto de gestorIA Reparto. Desde `gestoria/apps/reparto-android`, ejecuta `npx eas-cli login` y `npx eas-cli init`. Si EAS pide editar la configuración dinámica, añade el identificador público del proyecto en `extra.eas.projectId` de `app.config.ts`. El paquete Android es `com.gestoria24.reparto`.
2. Para activar los avisos, crea un proyecto en Firebase y registra ese mismo paquete como app Android. En EAS crea la variable **de tipo archivo** `GOOGLE_SERVICES_JSON` en el entorno de producción con el archivo de configuración de esa app. En Google Cloud habilita Firebase Cloud Messaging API v1. A la cuenta de servicio de envío dale el permiso de enviar mensajes de Firebase. Guarda su JSON en el secreto `GESTORIA_FCM_SERVICE_ACCOUNT` del servidor de gestorIA. Puedes probar las entregas sin configurar Firebase. [Guía de Firebase](https://firebase.google.com/docs/cloud-messaging/send/v1-api)
3. Desde la carpeta de Android, ejecuta `npx eas-cli build -p android --profile production`. Elige la firma administrada por EAS. Cuando termine, descarga el APK desde esa compilación. En `npx eas-cli credentials -p android` descarga una copia de la llave. Guarda la llave, el alias y sus contraseñas en el gestor de contraseñas del dueño. Las actualizaciones deben llevar la misma firma y un `android.versionCode` mayor. [Guía de Expo](https://docs.expo.dev/build-reference/apk/)
4. En 2026 registra a gestorIA en Android Developer Console para distribución fuera de Google Play. Verifica la identidad de la organización y registra el paquete con el certificado de firma que usaste en EAS. [Guía de Android](https://developer.android.com/developer-verification)
5. Antes de ofrecer la descarga, usa el APK un día en Samsung, Xiaomi y Motorola. Prueba correo y contraseña, la cámara y la galería, una pausa, dos tiendas, pantalla apagada, última entrega, falta de señal, batería baja, reinicio y un aviso FCM con la app cerrada. Prueba una actualización firmada sobre la versión anterior. Anota versión de Android, batería y datos usados. La exportación de JavaScript en CI no prueba estos pasos.
6. Calcula la huella del APK con `Get-FileHash -Algorithm SHA256 -LiteralPath reparto-1.apk`. En el bucket privado de gestorIA, sube primero el APK a `releases/android/reparto-1.apk`. Después sube `releases/android/current.json` con los datos reales. Por ejemplo, para la primera versión:
   ```json
   {"latest":1,"minimum":1,"sha256":"<huella real de 64 caracteres en minúsculas>","notes":"Primera versión para Android."}
   ```
   Abre `https://gestoria24.com/android`, pública y sin cuenta. La página ofrece descargar solo cuando el servidor encuentra el manifiesto y el archivo; hasta entonces dice que aún no está disponible. En versiones futuras, sube `minimum` solo si el servidor deja de entender la ubicación de versiones anteriores.
7. En Android se entra por correo y contraseña. Quien creó la cuenta con Google puede usar «¿Olvidaste tu contraseña?», abrir su correo, elegir una contraseña y volver a Reparto. La entrada con Google dentro de Android queda pendiente.

## Qué faltaría para Google Play

Estudio para más adelante: no se ha creado ninguna cuenta ni enviado nada. Los requisitos cambian; revisarlos en Play Console antes de empezar.

Ya está preparado: el perfil `play` de `eas.json` arma el AAB con `EXPO_PUBLIC_DISTRIBUTION=play`, sin el permiso `REQUEST_INSTALL_PACKAGES` y con la actualización propia apagada (Google Play no admite que una app se actualice por fuera de la tienda).

Falta:

1. **Cuenta de organización** de SALLCA GROUP E.I.R.L., con su número **D-U-N-S** (los datos deben coincidir con los de la empresa), la verificación de identidad, un correo y un teléfono públicos y el pago único de registro. [Requisitos de la cuenta](https://support.google.com/googleplay/android-developer/answer/13628312)
2. **Ubicación en segundo plano**: la declaración de permisos con un video que muestre la función, y antes de pedir el permiso un aviso propio y destacado que diga que Reparto recoge la ubicación también con la app cerrada o sin uso, para qué y hasta cuándo, con aceptación expresa. El texto de ahora en `location.ts` no dice todo eso. Conviene medir primero si basta el servicio en primer plano, sin ese permiso. [Ubicación en segundo plano](https://support.google.com/googleplay/android-developer/answer/9799150)
3. **Servicio en primer plano** de ubicación: su declaración en Play Console, también con video.
4. **Versión**: fuera de la prueba `versionCode` está fijo en 1 (`app.config.ts`); cada envío necesita uno mayor. Comprobar el nivel de API objetivo que exija Play.
5. **Firma**: decidir la llave en Play App Signing antes del primer envío. Para que quien instaló el APK actualice desde la tienda sin desinstalar, Play debe firmar con la misma llave.
6. **Ficha y formularios**: política de privacidad que nombre la app, la ubicación, las fotos y los avisos; Seguridad de los datos; cómo pedir que se elimine la cuenta, dentro de la app y por una dirección web; clasificación de contenido; público; ícono, capturas y descripción.
7. **Revisión**: una cuenta de ensayo con una tienda y pedidos para quien revisa, sin datos de clientas reales.
8. **Pruebas**: una ronda en pista interna con el AAB firmado antes de producción, y quitar de `/android` la descarga directa cuando la tienda sea el camino.
