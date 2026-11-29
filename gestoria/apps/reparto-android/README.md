# Publicar gestorIA Reparto en Android

## Instalar una versión de prueba desde GitHub

Desde tu Android abre **Releases** en el repositorio público, elige **Reparto de prueba** con la versión deseada y toca el archivo `.apk` en **Assets**. Este enlace funciona sin cuenta de GitHub. Toca el archivo para instalar **Reparto de prueba**. El nombre incluye la versión del proyecto, el número de compilación y el commit. La firma se genera para cada ejecución. Para instalar otra compilación, primero desinstala la prueba anterior. El archivo de la versión queda en Releases. La copia interna de Actions se conserva 30 días.

El APK abre Reparto para entrar, completar el perfil y ver los pedidos asignados. Por defecto usa reparto.gestoria24.com y servidor.gestoria24.com. Para usar una tienda de ensayo configura juntos los orígenes HTTPS en `COURIER_PREVIEW_SITE` y `COURIER_PREVIEW_API`. Antes de publicar, GitHub comprueba que la entrada a Reparto y la API responden.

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
   Abre `https://reparto.gestoria24.com/android`. La página ofrece descargar cuando el servidor encuentra el manifiesto y el archivo. En versiones futuras, sube `minimum` solo si el servidor deja de entender la ubicación de versiones anteriores.
7. En Android se entra por correo y contraseña. Quien creó la cuenta con Google puede usar «¿Olvidaste tu contraseña?», abrir su correo, elegir una contraseña y volver a Reparto. La entrada con Google dentro de Android queda pendiente.
