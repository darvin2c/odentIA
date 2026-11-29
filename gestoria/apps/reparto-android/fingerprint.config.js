// La huella de la base nativa (`runtimeVersion`) de las actualizaciones por aire. El número de
// versión cambia en cada APK sin cambiar lo nativo: no entra, así el JavaScript publicado llega a
// todos los APK con la misma base.
const { DEFAULT_SOURCE_SKIPS, SourceSkips } = require("expo/fingerprint")

/** @type {import("expo/fingerprint").Config} */
module.exports = { sourceSkips: DEFAULT_SOURCE_SKIPS | SourceSkips.ExpoConfigVersions }
