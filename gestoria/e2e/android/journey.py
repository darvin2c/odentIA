"""Recorrido en Android con la API y PostgreSQL de ensayo del repositorio.

Primero el recorrido principal (entrar, perfil, QR, alta por tienda, salir, ubicación, cobro y
entrega), que decide si el ensayo pasa. Después, una galería de pantallas para compararlas con el
lienzo («Reparto: la interfaz nueva»): cada captura y lo que la prepara van envueltos y nunca hacen
fallar el recorrido. Todo queda en `android-screens/`.
"""
from pathlib import Path
import base64
import json
import re
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zlib

import updates

ACCOUNT = "http://127.0.0.1:4711"
API = "http://127.0.0.1:4710"
STORE_ID = "4f9a3c2e-8b1d-4e6f-9a7c-2d5b8e1f3a60"
STORE = API + "/api/stores/" + STORE_ID
# La segunda tienda de Rosa: la abre `server.ts` con `E2E_ANDROID_TRACE=1`.
HOJA = API + "/api/stores/9c2f4e1a-7b3d-4c5e-8f6a-1d2b3c4e5f60"
PACKAGE = "com.gestoria24.reparto.preview"
# El sitio de ensayo cuyos enlaces abre la app (`EXPO_PUBLIC_PREVIEW_SITE` del flujo).
SITE = "https://reparto.test"
LOCATION = ("ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "ACCESS_BACKGROUND_LOCATION")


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


def maybe(name, work):
    """Un paso de la galería: si falla, se dice y se sigue. El recorrido principal no depende de él."""
    try:
        return work()
    except Exception as error:  # noqa: BLE001 — la galería nunca frena el ensayo
        print(f"Galería: no se pudo {name}: {error}"[:1500], flush=True)
        return None


def adb(*args):
    return subprocess.check_output(["adb", *args], text=True, timeout=35).strip()


def send(url, data=None, token=None, method=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, data=None if data is None else json.dumps(data).encode(),
                                 headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=12) as res:
            return json.loads(res.read() or b"null")
    except urllib.error.HTTPError as error:
        # Lo que dijo el servidor, para saber por qué (un 409 a secas no dice nada).
        detail = error.read().decode(errors="replace")[:400]
        raise RuntimeError(f"{error.code} {method or ('POST' if data is not None else 'GET')} "
                           f"{url.replace(API, '')}: {detail}") from error


def send_form(url, fields, files, token):
    """Un envío multipart (Tu marca, las capturas): campos de texto y archivos PNG."""
    boundary = "ensayo" + uuid.uuid4().hex
    body = b""
    for key, value in fields.items():
        body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n"
                 f"{value}\r\n").encode()
    for key, data in files.items():
        body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"; "
                 f"filename=\"{key}.png\"\r\nContent-Type: image/png\r\n\r\n").encode() + data + b"\r\n"
    body += f"--{boundary}--\r\n".encode()
    req = urllib.request.Request(url, data=body, method="POST", headers={
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "Authorization": "Bearer " + token,
    })
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read() or b"null")


def png(color=(190, 24, 93)):
    """Una foto de ensayo (64 × 64 de un color): la API mira que sea una imagen de verdad."""
    raw = b"".join(b"\x00" + bytes(color) * 64 for _ in range(64))
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 64, 64, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def token(who):
    """El token de una persona sin cambiar con quién está la app (vence a los 15 minutos)."""
    return send(ACCOUNT + "/__token/" + who, {})["token"]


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
        # La hoja de la batería (una vez, al activar la ubicación) no frena nada: «Ahora no».
        if any(n.get("text") == "Batería durante el reparto" for n in nodes) and pattern != "Batería durante el reparto":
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
                if re.fullmatch(pattern, node.get(key, ""), re.IGNORECASE | re.DOTALL):
                    return node
        if scroll:
            adb("shell", "input", "swipe", "480", "1550", "480", "620", "350")
        time.sleep(.4)
    print(adb("logcat", "-d", "-t", "1500", "-s", "AndroidRuntime:E", "ReactNativeJS:E")[-2500:], flush=True)
    visible = [n.get("text") or n.get("content-desc") for n in nodes]
    raise AssertionError(f"No apareció {pattern}. Pantalla: {list(filter(None, visible))}")


def tap(pattern, **kwargs):
    press(wait(pattern, **kwargs))


def tap_if(pattern, timeout=6, **kwargs):
    """Toca si aparece; si no, sigue."""
    try:
        tap(pattern, timeout=timeout, **kwargs)
        return True
    except AssertionError:
        return False


def press(node):
    x, y, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    adb("shell", "input", "tap", str((x + right) // 2), str((y + bottom) // 2))


def hide_keyboard():
    """Cierra el teclado si está abierto (Atrás solo lo cierra; no sale de la pantalla)."""
    shown = adb("shell", "dumpsys", "input_method")
    if "mInputShown=true" in shown or "isInputViewShown=true" in shown:
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
        time.sleep(1)


def back():
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(1)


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
        # `input text` corta en los espacios: Android los recibe como «%s».
        adb("shell", "input", "text", value.replace(" ", "%s"))
        if focused.get("password") != "true":
            entered = wait(label, widget="android.widget.EditText")
            if entered.get("text") != value:
                raise AssertionError(f"El campo {label} no recibió el texto de ensayo")
        # Termina de editar el campo de una línea igual que «Listo» en el teclado.
        adb("shell", "input", "keyevent", "KEYCODE_ENTER")
        return
    raise AssertionError(f"Android no enfocó el campo {label}")


def today_of(base, owner):
    return send(base + "/dispatch", token=owner)["today"]


def new_order(owner, base, *, name, phone, address, method, delivery, variant, courier=None,
              pays_with=None, packed=True):
    """Un pedido de hoy, asignado al repartidor y empacado (por salir)."""
    data = {"customerName": name, "customerPhone": phone, "channel": "whatsapp", "address": address,
            "lines": [{"variantId": variant, "quantity": 1}], "deliveryMethodId": delivery,
            "paymentMethodId": method, "deliverOn": today_of(base, owner)}
    if pays_with:
        data["paysWithCents"] = pays_with
    order = send(base + "/orders", data, owner)["order"]["id"]
    if courier:
        send(base + "/orders/" + order + "/courier", {"courier": {"courierId": courier}}, owner)
    if packed:
        send(base + "/orders/" + order + "/packed", {}, owner)
    return order


def new_product(owner, base, name, price):
    product = send(base + "/products", {"name": name, "listPriceCents": price,
                   "options": [{"name": "Talla", "values": ["38"]}]}, owner)["product"]["id"]
    variant = send(base + "/products/" + product, token=owner)["product"]["variants"][0]["id"]
    send(base + "/variants/" + variant + "/movements", {"kind": "entry", "quantity": 10}, owner)
    return variant


def seed_order(token_, courier):
    """El pedido del recorrido principal: Rocío paga en efectivo en la puerta."""
    method = send(STORE + "/payment-methods", {"kind": "cash"}, token_)["method"]["id"]
    delivery = send(STORE + "/delivery-methods", {
        "name": "Entrega Android", "type": "DeliveryModeOwnFleet", "cost": "fixed",
        "priceCents": 0, "acceptsPayOnDelivery": True,
    }, token_)["method"]["id"]
    variant = new_product(token_, STORE, "Zapatilla del reparto", 12900)
    order = new_order(token_, STORE, name="Rocío Paredes", phone="+51987654321",
                      address="Av. Los Ruiseñores 312", method=method, delivery=delivery,
                      variant=variant, courier=courier)
    return {"order": order, "cash": method, "delivery": delivery, "variant": variant, "courier": courier}


def brand(owner, base, color):
    """El color de «Tu marca»: Reparto pinta la banda y las iniciales de la tienda con él."""
    send_form(base + "/brand", {"publicName": "", "brandColor": color}, {}, owner)


def register_and_welcome():
    """Registrarse, «Revisa tu correo» y el botón del correo que abre la app (tablero 04)."""
    tap("Registrarme como repartidor")
    wait(r"Regístrate como repartidor")
    shot("01b-registro")
    type_into("Tu nombre", "Kevin Rojas")
    type_into("Correo", "kevin@reparto.test")
    type_into("Contraseña", "clave-de-prueba")
    # Con el teclado abierto, la casilla y el botón quedan debajo: se cierra antes de tocarlos.
    hide_keyboard()
    tap(r"Acepto los términos de uso y la política de privacidad", scroll=True)
    shot("01b-registro-lleno")
    tap("Crear mi cuenta", scroll=True, button=True)
    try:
        wait(r"Revisa tu correo", timeout=20)
    except AssertionError:
        # Para saber por qué no avanza: lo que se ve y cómo quedó cada control.
        shot("01x-registro-no-avanza")
        for node in screen():
            if node.get("clickable") == "true":
                print("Registro:", node.get("content-desc") or node.get("text"), node.get("checked"),
                      node.get("enabled"), node.get("bounds"), flush=True)
        tap("Crear mi cuenta", button=True)
        wait(r"Revisa tu correo", timeout=30)
    shot("01c-revisa-tu-correo")
    # El botón del correo: un enlace https de la página de Reparto con el token de confirmar.
    payload = base64.urlsafe_b64encode(json.dumps({"email": "kevin@reparto.test"}).encode()).decode().rstrip("=")
    link = f"{SITE}/courier/email#verify=eyJhbGciOiJub25lIn0.{payload}.ensayo"
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", f"'{link}'",
        "-n", PACKAGE + "/.MainActivity")
    wait(r"Listo, Kevin\.\s*Ya estás dentro", timeout=60)
    shot("01d-bienvenida")
    tap("Completar mi perfil")
    wait("Completa tu perfil de repartidor")


def sign_in():
    """La entrada de siempre, con correo y contraseña."""
    type_into("Correo", "kevin@reparto.test")
    type_into("Contraseña", "clave-de-prueba")
    tap("Entrar", scroll=True)
    wait("Completa tu perfil de repartidor")


def main():
    send(ACCOUNT + "/__como/rosa", {})
    owner = send(ACCOUNT + "/api/auth/token")["token"]
    send(ACCOUNT + "/__como/nadie", {})
    for port in ("4710", "4711"):
        adb("reverse", "tcp:" + port, "tcp:" + port)
    adb("install", "-r", sys.argv[1])
    # La ubicación se concede recién en la explicación de «Salí» (tablero 05): así se ve antes.
    adb("emu", "geo", "fix", "-77.042", "-12.046")
    adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    adb("shell", "wm", "dismiss-keyguard")
    adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
    wait("Entra a repartir", timeout=90)
    shot("01-entrar")
    try:
        register_and_welcome()
    except (AssertionError, subprocess.SubprocessError) as error:
        # Si el registro o el enlace no se pudieron ver, se entra como siempre, desde cero.
        print(f"Galería: registro y bienvenida no se vieron ({error}); entra con su contraseña."[:1500], flush=True)
        adb("shell", "pm", "clear", PACKAGE)
        send(ACCOUNT + "/__como/nadie", {})
        adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
        wait("Entra a repartir", timeout=90)
        sign_in()
    shot("02-perfil")
    tap("Guardar perfil")
    tap("Mostrar mi QR", scroll=True)
    # El código va en dos grupos de 4 («K7M4 X9PD»), como el lienzo.
    node = wait(r"(?-i:[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4} [23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4})")
    code = (node.get("text") or node.get("content-desc")).replace(" ", "")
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
    # El color de la tienda del lienzo: la banda y las iniciales de Calzados Rosa.
    maybe("poner el color de Calzados Rosa", lambda: brand(owner, STORE, "#BE185D"))
    seed = seed_order(owner, courier)
    order = seed["order"]
    adb("shell", "input", "swipe", "480", "650", "480", "1900", "300")
    # «Te agregó…» sube como hoja con un solo botón, que lleva a «Hoy».
    wait("Te agregó Calzados Rosa")
    shot("04-te-agrego")
    tap("Ver mis entregas")
    complete_order()
    for _ in range(30):
        result = send(STORE + "/orders/" + order, token=token("rosa"))["order"]
        if result["state"] == "delivered":
            assert result["payments"][0]["status"] == "confirmed"
            assert not send(STORE + "/dispatch/couriers-live", token=token("rosa")), "La tienda aún ve el viaje terminado"
            print("Verificados en Android: entrada, perfil, QR, alta por tienda, salida, cobro y entrega.", flush=True)
            gallery(seed)
            open_without_server()
            adb("shell", "am", "force-stop", PACKAGE)
            send(ACCOUNT + "/__como/nadie", {})
            adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
            wait("Entra a repartir", timeout=90)
            shot("10-entrar-otra-vez")
            print("Verificado en Android: cierre con la sesión vencida.")
            waiting_and_no_signal()
            updates.main(sys.argv[1])
            return
        time.sleep(2)
    print("Estado del pedido de ensayo:", result.get("state"), flush=True)
    print("Pantalla:", [n.get("text") or n.get("content-desc") for n in screen() if n.get("text") or n.get("content-desc")], flush=True)
    raise AssertionError("La tienda no recibió el pago y la entrega")


def open_without_server():
    """Cerrada del todo y sin servidor, abre en «Hoy» con lo guardado (ADR 0253)."""
    adb("shell", "am", "force-stop", PACKAGE)
    for port in ("4710", "4711"):
        adb("reverse", "--remove", "tcp:" + port)
    try:
        started = time.monotonic()
        launch = adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
        wait(r"HOY · .*", timeout=15)
        seconds = time.monotonic() - started
        total = re.search(r"TotalTime: (\d+)", launch)
        print(f"Apertura sin servidor: primera pantalla {total.group(1) if total else '?'} ms; "
              f"«Hoy» comprobado a los {seconds:.1f} s (incluye leer la pantalla).", flush=True)
        # Con la lista guardada, la franja no dice que falta salir ni que no lleva pedidos.
        wait(r"Tu ubicación se revisa cuando llegue la lista.", timeout=15)
        shot("34-abre-sin-servidor")
        wait(r"Sin señal.*|Actualizando.*", timeout=40)
        shot("35-abre-sin-servidor-aviso")
    finally:
        for port in ("4710", "4711"):
            adb("reverse", "tcp:" + port, "tcp:" + port)


def waiting_and_no_signal():
    """Sin nada guardado: Sofi en moto mientras el servidor demora y triste si no hay conexión."""
    adb("shell", "am", "force-stop", PACKAGE)
    send(ACCOUNT + "/__demora/16000", {})
    try:
        adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
        # La moto se mueve: `uiautomator` no sirve aquí; se mira la pantalla por tiempo.
        time.sleep(4)
        shot("36-cargando-moto")
        time.sleep(7)
        shot("37-esta-tardando")
    finally:
        send(ACCOUNT + "/__demora/0", {})
    adb("shell", "am", "force-stop", PACKAGE)
    adb("reverse", "--remove", "tcp:4711")
    try:
        adb("shell", "am", "start", "-n", PACKAGE + "/.MainActivity")
        wait("No hay conexión", timeout=40)
        shot("38-sin-conexion")
    finally:
        adb("reverse", "tcp:4711", "tcp:4711")
    # Vuelve a probar sola.
    wait("Entra a repartir", timeout=60)
    print("Verificado en Android: espera, sin conexión y reintento.", flush=True)


def complete_order():
    # En «Hoy», lo de la tienda por salir abre la revisión de paquetes; marcarlos es opcional y
    # «Salí con…» sigue encendido sin marcar (lo dice el pie).
    wait(r"Revisar y salir", scroll=True)
    shot("05-hoy-antes")
    tap(r"Revisar y salir", scroll=True)
    wait(r".*Zapatilla del reparto.*")
    wait(r"Sin marcar: .*Puedes salir igual\.")
    shot("06-salir")
    tap(r"Salí con .*", button=True)
    # La primera vez, antes de que Android pregunte, la app explica quién ve la ubicación y cuándo
    # (tablero 05). Se concede justo antes de «Continuar»: Android ya no tiene nada que preguntar.
    try:
        wait(r"Tu ubicación, solo durante el reparto", timeout=90)
        shot("06b-permiso-ubicacion")
    except AssertionError as error:
        print(f"Galería: no se vio la explicación de la ubicación: {error}"[:1500], flush=True)
    for permission in LOCATION:
        adb("shell", "pm", "grant", PACKAGE, "android.permission." + permission)
    tap_if("Continuar", timeout=8, button=True)
    # Android recibe coordenadas de ensayo. La tienda debe ver el punto que envió la app.
    until = time.monotonic() + 150
    while time.monotonic() < until:
        latitude = -12.046 - (150 - (until - time.monotonic())) * 0.000015
        adb("emu", "geo", "fix", "-77.042", f"{latitude:.6f}")
        live = send(STORE + "/dispatch/couriers-live", token=token("rosa"))
        if any(abs((row.get("lat") or 0) + 12.046) < .004 for row in live):
            break
        # Si la explicación apareció tarde, se sigue con «Continuar».
        if any(n.get("text") == "Continuar" for n in screen()):
            tap_if("Continuar", timeout=3, button=True)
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
    # La tecla «Enter» de adb saca a Android del modo táctil y dibuja el foco del teclado físico
    # (el recuadro gris en «Justo»): un toque en la pregunta lo devuelve al modo táctil.
    tap_if(r"¿Cuánto te dio\?", timeout=3, widget="android.widget.TextView")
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


# --------------------------------------------------------------------------------- la galería


def seed_gallery(seed):
    """Un día como el del lienzo: varias formas de cobro, un pagado, la agencia y otra tienda."""
    owner, kevin = token("rosa"), token("kevin")
    ids = {}
    courier, cash, delivery = seed["courier"], seed["cash"], seed["delivery"]
    maybe("agregar el POS", lambda: send(STORE + "/payment-methods", {"kind": "pos"}, owner))
    yape = maybe("agregar el Yape", lambda: send(STORE + "/payment-methods", {
        "kind": "yape", "phone": "+51987000111", "holder": "Calzados Rosa"}, owner)["method"]["id"])
    sandal = maybe("crear la sandalia", lambda: new_product(owner, STORE, "Sandalia Lima taco 5", 15200)) or seed["variant"]
    ids["maria"] = maybe("crear el pedido de María", lambda: new_order(
        owner, STORE, name="María Fernanda del Castillo", phone="+51987000222",
        address="Calle Los Tulipanes 128, La Molina", method=cash, delivery=delivery,
        variant=sandal, courier=courier))
    ids["luis"] = maybe("crear el pedido de Luis", lambda: new_order(
        owner, STORE, name="Luis Alberto Ramírez", phone="+51987000333",
        address="Av. Angamos Este 2521, San Borja", method=cash, delivery=delivery,
        variant=seed["variant"], courier=courier, pays_with=20000))

    def paid(order):
        """Pagó antes con Yape: la tienda anota la captura y la confirma."""
        send_form(STORE + "/orders/" + order + "/receipt",
                  {"amountCents": "12900", "operation": "", "methodId": yape}, {"proof": png()}, owner)
        detail = send(STORE + "/orders/" + order, token=owner)["order"]
        payment = next(p for p in detail["payments"] if p["status"] != "confirmed")
        send(STORE + "/orders/" + order + "/payments/" + payment["id"] + "/review",
             {"decision": "confirm", "notify": False}, owner)

    def jorge():
        order = new_order(owner, STORE, name="Jorge Poma Salas", phone="+51987000444",
                          address="Av. Primavera 1840, Surco", method=yape, delivery=delivery,
                          variant=seed["variant"], packed=False)
        paid(order)
        send(STORE + "/orders/" + order + "/courier", {"courier": {"courierId": courier}}, owner)
        send(STORE + "/orders/" + order + "/packed", {}, owner)
        return order
    if yape:
        ids["jorge"] = maybe("crear el pedido pagado de Jorge", jorge)

    def agency():
        method = send(STORE + "/delivery-methods", {
            "name": "Por Shalom", "type": "ParcelService", "cost": "free", "agencies": ["Shalom"],
            "freight": "on_pickup"}, owner)["method"]["id"]
        order = new_order(owner, STORE, name="Ana Torres Vilca", phone="+51987000555",
                          address="Arequipa", method=yape, delivery=method,
                          variant=seed["variant"], packed=False)
        # Cada paso con su nombre: si uno no se puede, el registro dice cuál y qué respondió.
        for name, step in (
            ("pagarlo", lambda: paid(order)),
            ("anotar la agencia", lambda: send(STORE + "/orders/" + order + "/shipping",
                                               {"agency": "Shalom", "tracking": None}, owner)),
            ("asignarle a Kevin", lambda: send(STORE + "/orders/" + order + "/courier",
                                               {"courier": {"courierId": courier}}, owner)),
            ("empacarlo", lambda: send(STORE + "/orders/" + order + "/packed", {}, owner)),
        ):
            maybe(f"{name} (pedido por agencia)", step)
        return order
    if yape:
        ids["ana"] = maybe("crear el pedido por agencia de Ana", agency)

    def hoja():
        """Hoja Viva, verde: Kevin también reparte para ella (dos tiendas en «Hoy»)."""
        maybe("poner el color de Hoja Viva", lambda: brand(owner, HOJA, "#1F7A4D"))
        method = send(HOJA + "/payment-methods", {"kind": "cash"}, owner)["method"]["id"]
        delivery_h = send(HOJA + "/delivery-methods", {
            "name": "Reparto propio", "type": "DeliveryModeOwnFleet", "cost": "fixed",
            "priceCents": 0, "acceptsPayOnDelivery": True}, owner)["method"]["id"]
        plant = new_product(owner, HOJA, "Monstera deliciosa", 8900)
        code = send(API + "/api/courier/pairing", {}, kevin)["code"]
        send(HOJA + "/couriers/pairing", {"code": code}, owner)
        mine = next(c["id"] for c in send(HOJA + "/couriers", token=owner)["couriers"] if c["name"] == "Kevin Rojas")
        return new_order(owner, HOJA, name="Carla Mendoza", phone="+51987000666",
                         address="Av. Arequipa 3120, San Isidro", method=method,
                         delivery=delivery_h, variant=plant, courier=mine)
    ids["carla"] = maybe("abrir el día de Hoja Viva", hoja)
    ids["yape"] = yape
    return ids


def door_cents(order_id):
    """Lo que cobra en la puerta, como lo ve el repartidor."""
    for day in send(API + "/api/courier/today", token=token("kevin"))["days"]:
        for one in day["orders"]:
            if one["id"] == order_id:
                return one["doorCents"] or one["dueCents"]
    raise AssertionError("El repartidor no ve ese pedido")


def gallery(seed):
    """Lo que el lienzo dibuja y el recorrido principal no pasa. Nada de aquí hace fallar el ensayo."""
    ids = maybe("armar el día de la galería", lambda: seed_gallery(seed)) or {}
    try:
        maybe("ver «Te agregó Hoja Viva»", lambda: (wait("Te agregó Hoja Viva", timeout=40),
                                                   shot("11-te-agrego-hoja"), tap("Ver mis entregas")))
        maybe("ver «Hoy» antes de salir", lambda: (wait("Recoge en la tienda", scroll=True, timeout=40),
                                                  adb("shell", "input", "swipe", "480", "650", "480", "1900", "300"),
                                                  shot("12-hoy-dos-tiendas")))
        maybe("ver «Hoy» de noche", night)
        maybe("salir con lo de las dos tiendas", leave_all)
        maybe("ver «Hoy» en la calle", lambda: (wait(r"\d+ paradas? · .* te ve\.", timeout=90),
                                               shot("16-hoy-en-la-calle-varios")))
        maybe("ver «Hoy» con letra grande", big_font)
        maybe("pausar y reanudar", pause)
        maybe("ver la batería baja", low_battery)
        maybe("ver «Sin señal»", no_signal)
        if ids.get("maria"):
            maybe("cobrar a María", lambda: charge_maria(ids["maria"], ids.get("yape")))
        if ids.get("jorge"):
            maybe("entregar lo pagado de Jorge", lambda: (tap_if(r"Jorge P\..*", timeout=8, scroll=True), tap("Entregar", button=True),
                                                         wait(r"Ya está pagado.*"), shot("28-entregar-pagado"), back()))
        if ids.get("ana"):
            maybe("ver la agencia", lambda: (tap_if(r"Ana T\. · agencia.*", timeout=8, scroll=True), tap(r"Dejar en .*", button=True),
                                            wait(r"N\.º de envío de .*"), shot("29-agencia"), back()))
        if ids.get("luis"):
            maybe("cobrar con vuelto a Luis", charge_luis)
        maybe("ver Mi QR", lambda: (tap("Yo"), tap("Mostrar mi QR", scroll=True),
                                   wait(r"Sirve una vez\..*"), shot("33-mi-qr"), tap("Volver a Yo"), tap("Hoy")))
    finally:
        # Lo del emulador vuelve a como estaba, pase lo que pase.
        for command in (("shell", "cmd", "uimode", "night", "no"),
                        ("shell", "settings", "put", "system", "font_scale", "1.0"),
                        ("shell", "wm", "size", "reset"),
                        ("shell", "dumpsys", "battery", "reset"),
                        ("reverse", "tcp:4710", "tcp:4710")):
            maybe("dejar el emulador como estaba", lambda command=command: adb(*command))


def night():
    adb("shell", "cmd", "uimode", "night", "yes")
    time.sleep(3)
    shot("13-hoy-noche")
    adb("shell", "cmd", "uimode", "night", "no")
    time.sleep(2)


def leave_all():
    """«Revisar y salir» de cada tienda: la revisión con sus etiquetas, «Salí» y «Deshacer»."""
    for n in range(2):
        if not tap_if(r"Revisar y salir", timeout=15, scroll=True):
            return
        wait(r"Revisa que llevas .*")
        if n == 0:
            shot("14-salir-varios")
        tap(r"Salí con .*", button=True)
        if n == 0:
            wait("Deshacer", timeout=8)
            shot("15-hoy-deshacer")
        time.sleep(6)


def big_font():
    """Letra grande del celular: «Abrir el mapa» sigue en una línea."""
    adb("shell", "settings", "put", "system", "font_scale", "1.3")
    time.sleep(3)
    shot("17-hoy-letra-grande")
    adb("shell", "settings", "put", "system", "font_scale", "1.0")
    time.sleep(2)


def pause():
    tap("Pausar", button=True)
    wait(r"¿Pausar tu ubicación\?")
    shot("18-pausa")
    tap("Confirmar pausa", button=True)
    wait(r"Tu ubicación está en pausa.*", timeout=30)
    shot("19-pausado")
    tap("Reanudar", button=True)
    wait(r"\d+ paradas? · .* te ve\.", timeout=60)


def low_battery():
    adb("shell", "dumpsys", "battery", "unplug")
    adb("shell", "dumpsys", "battery", "set", "level", "10")
    try:
        wait(r"Batería baja: mandamos tu punto cada 2 minutos\.", timeout=70)
        shot("20-bateria-baja")
    finally:
        adb("shell", "dumpsys", "battery", "reset")


def no_signal():
    """Sin el túnel al servidor, la app se queda sin señal: lo dice arriba y en la lista."""
    adb("reverse", "--remove", "tcp:4710")
    try:
        wait(r"Sin señal.*", timeout=60)
        shot("21-hoy-sin-senal")
    finally:
        adb("reverse", "tcp:4710", "tcp:4710")
        time.sleep(12)


def charge_maria(order, yape):
    """Efectivo que no alcanza (con el teclado de verdad), POS, Yape, la espera y el no confirmado."""
    # Si ya es la parada de «Ahora», no está en la lista: se sigue con la de abajo.
    tap_if(r"María F\..*", timeout=8, scroll=True)
    tap(r"Cobrar y entregar", button=True)
    wait(r"Cobrar · .*")
    shot("22-cobrar-formas")
    tap("Efectivo", button=True)
    tap("Otro", button=True)
    field = wait(r"¿Cuánto te dio\? .*", widget="android.widget.EditText")
    press(field)
    time.sleep(1)
    adb("shell", "input", "text", "100")
    wait(r"Faltan .* para completar el pago\.")
    shot("23-cobrar-falta-teclado")
    back()
    shot("24-cobrar-falta-rayado")
    tap(r"Tarjeta, POS", button=True)
    wait(r"Pasa la tarjeta por .*")
    shot("25-cobrar-pos")
    tap(r"Yape o Plin", button=True)
    wait(r".* yapea al número de .*")
    shot("26-cobrar-yape")
    if yape:
        # La captura que manda Kevin (como la cola de la app) y la tienda que dice que no coincide.
        send_form(API + f"/api/courier/stores/{STORE_ID}/orders/{order}/receipt",
                  {"datos": json.dumps({"key": str(uuid.uuid4()), "methodId": yape, "amountCents": door_cents(order)})},
                  {"captura": png((116, 24, 163))}, token("kevin"))
        wait(r"Esperando a Calzados Rosa", timeout=40)
        shot("26b-cobrar-espera")
        owner = token("rosa")
        detail = send(STORE + "/orders/" + order, token=owner)["order"]
        payment = next(p for p in detail["payments"] if p["status"] != "confirmed")
        send(STORE + "/orders/" + order + "/payments/" + payment["id"] + "/review",
             {"decision": "mismatch", "reason": "No llegó a la cuenta", "notify": False}, owner)
        wait(r"No se confirmó el Yape.*", timeout=40)
        shot("26c-cobrar-no-confirmado")
    tap("No se entregó", button=True)
    tap(r"No estaba: nadie abrió", button=True)
    shot("27-no-se-entrego")
    back()


def charge_luis():
    """Dijo que paga con S/ 200: el vuelto en grande; luego el mismo cobro a 360 × 740."""
    tap_if(r"Luis A\..*", timeout=8, scroll=True)
    tap(r"Cobrar y entregar", button=True)
    wait(r"Dale de vuelto .*")
    shot("30-cobrar-vuelto")
    back()
    # 360 × 740 dp con la densidad del Pixel 5 (440 dpi): 990 × 2035 píxeles.
    adb("shell", "wm", "size", "990x2035")
    try:
        time.sleep(3)
        shot("31-hoy-360")
        tap(r"Cobrar y entregar", button=True)
        wait(r"Cobrar · .*")
        shot("32-cobrar-360")
        back()
    finally:
        adb("shell", "wm", "size", "reset")
        time.sleep(2)


if __name__ == "__main__":
    main()
