import { expect, it } from "vitest"
import { androidRelease } from "./android-release.js"
import { memoryStorage } from "./files.js"
import { firebaseSender } from "./firebase.js"

it("no ofrece descargar antes de que existan el APK y su manifiesto", async () => {
  const manifest = new TextEncoder().encode(
    JSON.stringify({ latest: 2, minimum: 1, sha256: "a".repeat(64), notes: "Nueva versión" }),
  )
  for (const hasApk of [false, true]) {
    const bucket = memoryStorage()
    await bucket.put("releases/android/current.json", manifest, "application/json")
    if (hasApk)
      await bucket.put(
        "releases/android/reparto-2.apk",
        new Uint8Array([1]),
        "application/vnd.android.package-archive",
      )
    const release = await androidRelease(bucket)
    if (hasApk) expect(release.url).toContain("reparto-2.apk")
    else expect(release.url).toBeNull()
  }
  expect((await androidRelease()).url).toBeNull()
})
it("los avisos de Android quedan apagados sin Firebase", () => {
  expect(firebaseSender()).toBeNull()
  expect(firebaseSender("{}")).toBeNull()
})
