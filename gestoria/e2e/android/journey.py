"""Recorrido en Android con la API y PostgreSQL de ensayo del repositorio."""
from pathlib import Path
import json
import re
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

import updates

ACCOUNT = "http://127.0.0.1:4711"
STORE = "http://127.0.0.1:4710/api/stores/4f9a3c2e-8b1d-4e6f-9a7c-2d5b8e1f3a60"
PACKAGE = "com.gestoria24.reparto.preview"


SCREENS = Path("android-screens")


def shot(name):
    """Guarda cómo se ve la pantalla, para revisarla. Nunca hace fallar el recorrido."""
    try:
        SCREENS.mkdir(exist_ok=True)
        time.sleep(1)
        picture = subprocess.check_output(["adb", "exec-out", "screencap", "-p"], timeout=15)
        (SCREENS / f"{name}.png").write_bytes(picture)
    except (OSError, subprocess.SubprocessError):
        print(f"No se pudo guardar la pantalla {name}", flush=True)


def adb(*args):
    return subprocess.check_output(["adb", *args], text=True, timeout=35).strip()


def send(url, data=None, token=None, method=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, data=None if data is None else json.dumps(data).encode(),
                                 headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=12) as res:
        return json.loads(res.read() or b"null")


def screen():
    adb("shell", "uiautomator", "dump", "/sdcard/reparto-qa.xml")
    root = ET.fromstring(adb("shell", "cat", "/sdcard/reparto-qa.xml"))
    assert not root.findall(".//node[@class='android.webkit.WebView']"), "Apareció una pantalla web"
    return list(root.iter("node"))


def wait(pattern, *, scroll=False, timeout=45, widget=None, button=False):
    until = time.monotonic() + timeout
    nodes = []
    while time.monotonic() < until:
        try:
            nodes = screen()
        except (subprocess.CalledProcessError, ET.ParseError):
            time.sleep(.5)
            continue
        if any(n.get("text") in ("Quickstep isn't responding", "Pixel Launcher isn't responding") for n in nodes):
            close = next((n for n in nodes if n.get("text") == "Close app"), None)
            if close is not None:
                press(close)
                adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
                continue
        if any(n.get("text") == "Batería durante el reparto" for n in nodes):
            later = next((n for n in nodes if n.get("text", "").lower() == "ahora no"), None)
            if later is not None:
                press(later)
                continue
        for node in sorted(nodes, key=lambda n: n.get("class") != "android.widget.EditText"):
            if button and (node.get("clickable") != "true" or node.get("enabled") != "true"):
                continue
            if widget and node.get("class") != widget:
                continue
            for key in ("text", "content-desc"):
                if re.fullmatch(pattern, node.get(key, ""), re.IGNORECASE):
                    return node
        if scroll:
            adb("shell", "input", "swipe", "480", "1550", "480", "620", "350")
        time.sleep(.4)
    print(adb("logcat", "-d", "-t", "1500", "-s", "AndroidRuntime:E", "ReactNativeJS:E")[-2500:], flush=True)
    visible = [n.get("text") or n.get("content-desc") for n in nodes]
    raise AssertionError(f"No apareció {pattern}. Pantalla: {list(filter(None, visible))}")


def tap(pattern, **kwargs):
    press(wait(pattern, **kwargs))


def press(node):
    x, y, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    adb("shell", "input", "tap", str((x + right) // 2), str((y + bottom) // 2))


def type_into(label, value, *, scroll_first=False):
    # Un campo recién dibujado puede asomar por el borde encima del pie fijo del cobro.
    if scroll_first:
        adb("shell", "input", "swipe", "480", "1350", "480", "420", "420")
    for _ in range(4):
        field = wait(label, widget="android.widget.EditText", scroll=True)
        press(field)
        time.sleep(.4)
        focused = next((n for n in screen() if n.get("class") == "android.widget.EditText"
                        and re.fullmatch(label, n.get("content-desc", ""), re.IGNORECASE)
                        and n.get("focused") == "true"), None)
        if focused is None:
            adb("shell", "input", "swipe", "480", "1350", "480", "420", "350")
            continue
        adb("shell", "input", "text", value)
        if focused.get("password") != "true":
            entered = wait(label, widget="android.widget.EditText")
            if entered.get("text") != value:
                raise AssertionError(f"El campo {label} no recibió el texto de ensayo")
        # Termina de editar el campo de una línea igual que «Listo» en el teclado.
        adb("shell", "input", "keyevent", "KEYCODE_ENTER")
        return
    raise AssertionError(f"Android no enfocó el campo {label}")


def seed_order(token, courier):
    def store(path, data=None):
        return send(STORE + path, data, token)
    method = store("/payment-methods", {"kind": "cash"})["method"]["id"]
    delivery = store("/delivery-methods", {
        "name": "Entrega Android", "type": "DeliveryModeOwnFleet", "cost": "fixed",
        "priceCents": 0, "acceptsPayOnDelivery": True,
    })["method"]["id"]
    product = store("/products", {"name": "Zapatilla del reparto", "listPriceCents": 12900,
                    "options": [{"name": "Talla", "values": ["38"]}]})["product"]["id"]
    variant = store("/products/" + product)["product"]["variants"][0]["id"]
    store("/variants/" + variant + "/movements", {"kind": "entry", "quantity": 5})
    order = store("/orders", {"customerName": "Rocío Paredes", "customerPhone": "+51987654321",
                  "channel": "whatsapp", "address": "Av. Los Ruiseñores 312",
                  "lines": [{"variantId": variant, "quantity": 1}], "deliveryMethodId": delivery,
                  "paymentMethodId": method, "deliverOn": store("/dispatch")["today"]})["order"]["id"]
    store("/orders/" + order + "/courier", {"courier": {"courierId": courier}})
    store("/orders/" + order + "/packed", {})
    return order


def main():
    send(ACCOUNT + "/__como/rosa", {})
    owner = send(ACCOUNT + "/api/auth/token")["token"]
    send(ACCOUNT + "/__como/nadie", {})
    for port in ("4710", "4711"):
        adb("reverse", "tcp:" + port, "tcp:" + port)
    adb("install", "-r", sys.argv[1])
    for permission in ("ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "ACCESS_BACKGROUND_LOCATION"):
        adb("shell", "pm", "grant", PACKAGE, "android.permission." + permission)
    adb("emu", "geo", "fix", "-77.042", "-12.046")
    adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    adb("shell", "wm", "dismiss-keyguard")
    adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
    wait("Entra a repartir", timeout=90)
    shot("01-entrar")
    type_into("Correo", "kevin@reparto.test")
    type_into("Contraseña", "clave-de-prueba")
    tap("Entrar", scroll=True)
    wait("Completa tu perfil de repartidor")
    shot("02-perfil")
    tap("Guardar perfil")
    tap("Mostrar mi QR", scroll=True)
    node = wait(r"(?-i:[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8})")
    code = node.get("text") or node.get("content-desc")
    print("Android muestra el QR; comprobando la lectura desde la pantalla.", flush=True)
    shot("03-mi-qr")
    picture = subprocess.check_output(["adb", "exec-out", "screencap", "-p"], timeout=15)
    Path("android-test-qr.png").write_bytes(picture)
    scanned = subprocess.check_output(["node", str(Path(__file__).with_name("read-qr.mjs"))],
                                      input=picture, timeout=25).decode()
    assert scanned == code, "El QR mostrado y el código escrito no coinciden"
    assert send(STORE + "/couriers/pairing/preview", {"code": code}, owner)
    send(STORE + "/couriers/pairing", {"code": code}, owner)
    couriers = send(STORE + "/couriers", token=owner)["couriers"]
    courier = next(c["id"] for c in couriers if c["name"] == "Kevin Rojas")
    order = seed_order(owner, courier)
    adb("shell", "input", "swipe", "480", "650", "480", "1900", "300")
    # «Te agregó…» sube como hoja con un solo botón, que lleva a «Hoy».
    wait("Te agregó Calzados Rosa")
    shot("04-te-agrego")
    tap("Ver mis entregas")
    complete_order(owner)
    for _ in range(30):
        result = send(STORE + "/orders/" + order, token=owner)["order"]
        if result["state"] == "delivered":
            assert result["payments"][0]["status"] == "confirmed"
            assert not send(STORE + "/dispatch/couriers-live", token=owner), "La tienda aún ve el viaje terminado"
            adb("shell", "am", "force-stop", PACKAGE)
            send(ACCOUNT + "/__como/nadie", {})
            adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
            wait("Entra a repartir", timeout=90)
            shot("10-entrar-otra-vez")
            print("Verificados en Android: entrada, perfil, QR, alta por tienda, salida, cobro, entrega y cierre con la sesión vencida.")
            updates.main(sys.argv[1])
            return
        time.sleep(2)
    print("Estado del pedido de ensayo:", result.get("state"), flush=True)
    print("Pantalla:", [n.get("text") or n.get("content-desc") for n in screen() if n.get("text") or n.get("content-desc")], flush=True)
    raise AssertionError("La tienda no recibió el pago y la entrega")


def complete_order(owner):
    # En «Hoy», lo de la tienda por salir abre la revisión de paquetes; marcarlos es opcional y
    # «Salí con…» sigue encendido sin marcar (lo dice el pie).
    wait(r"Revisar y salir", scroll=True)
    shot("05-hoy-antes")
    tap(r"Revisar y salir", scroll=True)
    wait(r".*Zapatilla del reparto.*")
    wait(r"Sin marcar: .*Puedes salir igual\.")
    shot("06-salir")
    tap(r"Salí con .*", button=True)
    # Android recibe coordenadas de ensayo. La tienda debe ver el punto que envió la app.
    until = time.monotonic() + 150
    while time.monotonic() < until:
        latitude = -12.046 - (150 - (until - time.monotonic())) * 0.000015
        adb("emu", "geo", "fix", "-77.042", f"{latitude:.6f}")
        live = send(STORE + "/dispatch/couriers-live", token=owner)
        if any(abs((row.get("lat") or 0) + 12.046) < .004 for row in live):
            break
        time.sleep(4)
    else:
        nodes = screen()
        print("Pantalla:", [n.get("text") or n.get("content-desc") for n in nodes if n.get("text") or n.get("content-desc")], flush=True)
        print("Viajes en la tienda:", [(bool(r.get("pausedAt")), r.get("lat"), r.get("accuracy")) for r in live], flush=True)
        print(adb("logcat", "-d", "-t", "5000", "-s", "AndroidRuntime:E", "ReactNativeJS", "ExpoLocation", "LocationModule")[-3500:], flush=True)
        raise AssertionError("La tienda no recibió la ubicación de ensayo de Android")
    # La parada de ahora va fija abajo, con «Llamar», «Abrir el mapa» y su acción.
    wait("Abrir el mapa")
    shot("07-hoy-en-la-calle")
    tap(r"Cobrar y entregar", button=True)
    tap(r"Efectivo", button=True)
    shot("08-cobrar")
    # Los montos rápidos («Justo», dos billetes) se prueban en `day.test.ts`; aquí, «Otro» con el
    # teclado abierto: el vuelto y el botón siguen a la vista.
    tap("Otro", button=True)
    type_into(r"¿Cuánto te dio\? .*", "150")
    wait(r"Dale de vuelto .*21(?:[,.]00)?")
    shot("08-cobrar-teclado")
    tap(r"Recibí .*Entregado", button=True)
    wait(r"Listo: entregaste a .*")
    shot("09-entregado")
    # Las otras dos pestañas, solo para verlas.
    try:
        for tab, name in (("Mi plata", "09-mi-plata"), ("Yo", "09-yo"), ("Hoy", "09-hoy-despues")):
            tap(tab, timeout=15)
            time.sleep(2)
            shot(name)
    except AssertionError as error:
        print(f"No se pudieron recorrer las pestañas: {error}", flush=True)


if __name__ == "__main__":
    main()
