"""Ensayo de las actualizaciones por aire en el emulador, con el script de firmar de producción.

1. La base nativa que calcula la publicación es la misma que trae el APK.
2. Una actualización firmada se baja sola y corre al volver a abrir la app.
3. Una que no arranca vuelve sola a la anterior, y sigue así al abrir de nuevo.
"""
from pathlib import Path
import json
import os
import re
import subprocess
import time

ROOT = Path(__file__).resolve().parents[3]
APP = ROOT / "gestoria/apps/reparto-android"
API = ROOT / "gestoria/apps/api"
PACKAGE = "com.gestoria24.reparto.preview"
CRASH = "Ensayo: esta actualización no arranca."


def adb(*args):
    return subprocess.check_output(["adb", *args], text=True, timeout=35).strip()


def run(*args, cwd, env=None):
    return subprocess.check_output(list(args), cwd=cwd, text=True, timeout=900,
                                   env={**os.environ, **(env or {})})


def labels():
    adb("shell", "uiautomator", "dump", "/sdcard/reparto-ota.xml")
    xml = adb("shell", "cat", "/sdcard/reparto-ota.xml")
    return re.findall(r'(?:text|content-desc)="([^"]+)"', xml)


def reopen():
    adb("shell", "am", "force-stop", PACKAGE)
    adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")


def device_log():
    return adb("logcat", "-d", "-t", "8000")


def show_log():
    lines = [l for l in device_log().splitlines()
             if re.search(r"ReactNativeJS|AndroidRuntime|expo|Updates|ErrorRecovery", l)]
    print(chr(10).join(lines[-80:]), flush=True)


def version_shown(timeout=60, blank_ok=False):
    """La línea «Versión …» de la pantalla; «caída» si Android avisa que se cerró."""
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        try:
            found = labels()
        except subprocess.CalledProcessError:
            time.sleep(1)
            continue
        line = next((t for t in found if t.startswith("Versión ")), None)
        if line:
            return line
        if any("keeps stopping" in t or "se detuvo" in t or t == "Close app" for t in found):
            return "caída"
        time.sleep(1)
    if blank_ok:
        return "en blanco"
    show_log()
    raise AssertionError(f"No apareció la versión. Pantalla: {labels()}")


def export(name, *, bytecode=True):
    out = Path(os.environ["RUNNER_TEMP"]) / name
    run("pnpm", "exec", "expo", "export", "--platform", "android", "--output-dir", str(out),
        "--max-workers", "2", *([] if bytecode else ["--no-bytecode"]), cwd=APP,
        env={"NODE_ENV": "production"})
    return out


def publish(dist, runtime):
    """Arma y firma con el script de producción, en la carpeta que lee la API de ensayo."""
    output = run("pnpm", "exec", "tsx", "src/android-updates-publish.ts", str(dist), runtime,
                 str(APP / os.environ["UPDATES_TEST_CERTIFICATE"]), os.environ["E2E_UPDATES_DIR"],
                 "http://127.0.0.1:4712", cwd=API, env={
                     "REPARTO_UPDATES_PRIVATE_KEY": Path(os.environ["UPDATES_TEST_KEY"]).read_text(),
                 })
    return re.search(r"\(([0-9a-f-]{36})\) lista", output).group(1)


def over_the_air(line):
    """Con una actualización por aire, la versión lleva además su día («Versión 2.1.0 · 30 nov.»)."""
    return line.startswith("Versión ") and " · " in line


def until_running(update_id, attempts=6):
    """Abre la app hasta que corra esa actualización: la primera vez solo la baja."""
    seen = []
    for _ in range(attempts):
        reopen()
        line = version_shown()
        seen.append(line)
        if over_the_air(line):
            return line
        time.sleep(8)
    raise AssertionError(f"No corrió la actualización {update_id[:6]}: {seen}")


def main(apk):
    embedded = subprocess.check_output(["unzip", "-p", apk, "assets/fingerprint"], text=True).strip()
    resolved = json.loads(run("node", "node_modules/expo-updates/bin/cli.js", "runtimeversion:resolve",
                              "--platform", "android", cwd=APP))["runtimeVersion"]
    assert resolved == embedded, f"La base del APK ({embedded}) y la de publicar ({resolved}) no coinciden"
    adb("reverse", "tcp:4712", "tcp:4712")
    reopen()
    first = version_shown()
    assert first.startswith("Versión ") and not over_the_air(first), first

    good = publish(export("update-good"), resolved)
    shown = until_running(good)
    print("Android corre la actualización por aire:", shown, flush=True)

    crash = export("update-crash", bytecode=False)
    metadata = json.loads((crash / "metadata.json").read_text())
    bundle = crash / metadata["fileMetadata"]["android"]["bundle"]
    bundle.write_text(f"throw new Error({json.dumps(CRASH)});\n" + bundle.read_text(encoding="utf-8"),
                      encoding="utf-8")
    bad = publish(crash, resolved)
    adb("logcat", "-c")
    # La primera vez la baja en silencio; después intenta abrirla, se cae y vuelve sola a la buena.
    reopen()
    time.sleep(20)
    lines = []
    for _ in range(6):
        reopen()
        line = version_shown(timeout=45, blank_ok=True)
        lines.append(line)
        if over_the_air(line) and CRASH in device_log():
            break
        if line == "caída":
            adb("shell", "input", "keyevent", "KEYCODE_BACK")
        time.sleep(5)
    else:
        show_log()
        raise AssertionError(f"La actualización que no arranca no volvió a la anterior: {lines}")
    # Ya marcada como fallida, no se vuelve a intentar.
    adb("logcat", "-c")
    reopen()
    again = version_shown()
    time.sleep(5)
    assert over_the_air(again), f"Después de volver, abrió {again}"
    assert CRASH not in adb("logcat", "-d", "-t", "8000"), "Volvió a intentar la actualización que no arranca"
    print(f"Android volvió sola a {good[:6]} tras la actualización {bad[:6]} que no arranca: {lines}", flush=True)
    adb("shell", "am", "force-stop", PACKAGE)
