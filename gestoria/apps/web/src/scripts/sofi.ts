// Sofi, el objeto vivo de la web (v5): un globo de chat de vidrio naranja con dos ojos, dibujado con
// un shader propio en three.js (`sofi-shader.ts`). Un solo lienzo fijo la dibuja sobre la página y
// ella viaja entre los lugares marcados con `data-sofi` (el héroe, cómo vende, la negociación, el
// pago, el cierre): va al que está más cerca del centro de la pantalla, con un resorte que la estira
// al volar.
//
// - La forma: una esfera que el shader de vértices aplana como un globo, le saca la colita, la
//   ondula y la aplasta (resorte) al tocarla o al llegar.
// - El vidrio: refracción y reflejo de un estudio de luz inventado en el shader, película fina que
//   cambia de color con el ángulo, brillos de ventana y un centro translúcido que deja ver la página.
// - Los ojos: dos píldoras dibujadas en el shader de fragmentos que parpadean, miran el puntero o lo
//   que importa y cambian con el humor (atenta, decidida, feliz).
//
// Cuida el celular: densidad de píxeles limitada, nada se dibuja cuando Sofi no está a la vista y
// la calidad baja sola si los cuadros se atrasan. Con «reducir movimiento» queda quieta: se dibuja
// solo cuando cambia el scroll, sin ondas, parpadeos ni vuelos.
import {
  AdditiveBlending,
  IcosahedronGeometry,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from "three"
import { ORANGE } from "../lib/sofi-palette"
import { glowFragment, glowVertex, sofiFragment, sofiUniforms, sofiVertex } from "./sofi-shader"

export type Mood = "atenta" | "decidida" | "feliz" | "curiosa"

type Place = {
  el: HTMLElement
  /** El tamaño de Sofi: el radio es esta fracción del lado menor del lugar. */
  escala: number
  humor: Mood
  /** Si se puede jugar con ella ahí (el cierre). */
  juego: boolean
}

const MOOD: Record<Mood, { feliz: number; decidida: number }> = {
  atenta: { feliz: 0, decidida: 0 },
  curiosa: { feliz: 0, decidida: 0 },
  decidida: { feliz: 0, decidida: 1 },
  feliz: { feliz: 1, decidida: 0 },
}

export type Sofi = {
  /** Fija el humor de un lugar (las escenas lo cambian mientras avanzan). */
  humor(el: HTMLElement, mood: Mood): void
  /** Que mire a un punto de la pantalla (px), o al puntero con `null`. */
  mirar(dot: { x: number; y: number } | null): void
  /** Un saltito con destello: festeja. */
  festejar(): void
  /** Un toque: se aplasta y rebota. */
  tocar(): void
  /** Mueve la colita un rato, como cuando escribe. */
  hablar(): void
}

/**
 * three.js pide WebGL 2. Sin aceleración (equipos sin tarjeta gráfica o con una que el navegador
 * no usa), dibujarla a pantalla completa con el procesador traba la página: queda la de CSS.
 */
function hayWebGL(): boolean {
  try {
    const c = document.createElement("canvas")
    const context = c.getContext("webgl2", { failIfMajorPerformanceCaveat: true })
    context?.getExtension("WEBGL_lose_context")?.loseContext()
    return !!context
  } catch {
    return false
  }
}

/** La Sofi quieta de CSS (`.sin-sofi`, base.css). */
function fallBack(): null {
  document.documentElement.classList.add("sin-sofi")
  return null
}

function createRenderer(canvas: HTMLCanvasElement): WebGLRenderer | null {
  try {
    return new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: "high-performance",
      failIfMajorPerformanceCaveat: true,
    })
  } catch {
    return null
  }
}

export function createSofi(quieta: boolean): Sofi | null {
  const elementos = [...document.querySelectorAll<HTMLElement>("[data-sofi]")]
  if (!elementos.length || !hayWebGL()) return fallBack()
  const places: Place[] = elementos.map((el) => ({
    el,
    escala: Number(el.dataset.sofiEscala ?? "0.5"),
    humor: (el.dataset.sofi as Mood) || "atenta",
    juego: el.hasAttribute("data-sofi-juego"),
  }))

  const canvas = document.createElement("canvas")
  canvas.className = "sofi-lienzo"
  canvas.setAttribute("aria-hidden", "true")
  document.body.appendChild(canvas)

  const phone = matchMedia("(max-width: 767px)").matches
  let dprTope = phone ? 1.5 : 1.75
  const renderer = createRenderer(canvas)
  if (!renderer) {
    canvas.remove()
    return fallBack()
  }
  renderer.setClearColor(0x000000, 0)
  // Si el equipo le quita el contexto o el dibujo no compila, también queda la de CSS.
  let off = false
  const giveUp = () => {
    if (off) return
    off = true
    canvas.remove()
    fallBack()
  }
  canvas.addEventListener("webglcontextlost", giveUp)
  renderer.debug.onShaderError = giveUp

  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, -2000, 2000)
  camera.position.z = 1000

  const uniforms = sofiUniforms(quieta)
  const material = new ShaderMaterial({
    vertexShader: sofiVertex,
    fragmentShader: sofiFragment,
    uniforms,
    transparent: true,
    depthWrite: true,
  })
  const detalle = phone ? 28 : 40
  const malla = new Mesh(new IcosahedronGeometry(1, detalle), material)
  scene.add(malla)

  const auraU = {
    uColor: { value: new Vector3().fromArray(ORANGE.bounce) },
    uFuerza: { value: 0.5 },
    uPre: { value: 1 },
  }
  const aura = new Mesh(
    new PlaneGeometry(1, 1),
    new ShaderMaterial({
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      uniforms: auraU,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  )
  aura.position.z = -400
  scene.add(aura)

  // ---------------------------------------------------------------- tamaño
  let width = 0
  let height = 0
  let dpr = 1
  const medir = () => {
    width = window.innerWidth
    height = window.innerHeight
    dpr = Math.min(window.devicePixelRatio || 1, dprTope)
    renderer.setPixelRatio(dpr)
    renderer.setSize(width, height, false)
    camera.left = -width / 2
    camera.right = width / 2
    camera.top = height / 2
    camera.bottom = -height / 2
    camera.updateProjectionMatrix()
    sucio = true
  }
  let sucio = true
  let dibujada = false
  medir()
  window.addEventListener("resize", medir)

  // ---------------------------------------------------------------- estado
  const pos = { x: width * 0.7, y: height * 0.3, vx: 0, vy: 0 }
  let radio = 0
  let radioV = 0
  let radioMeta = 0
  let place: Place | null = null
  let primera = true
  const aplasta = { s: 1, v: 0 }
  const moodOf = new Map<HTMLElement, Mood>()
  const animo = { feliz: 0, decidida: 0, brillo: 0 }
  const mira = { x: 0, y: 0, tx: 0, ty: 0 }
  let puntero: { x: number; y: number } | null = null
  let foco: { x: number; y: number } | null = null
  const rot = { x: 0, y: 0 }
  let proximoParpadeo = 1.5
  // Cada tanto da un saltito: se aplasta, sube y rebota.
  let proximoSalto = 3.5
  let salto = 0
  // La colita se mueve mientras habla; al festejar da una vuelta.
  let colita = 0
  let giro = 0
  let parpadeo = 0

  if (!quieta) {
    window.addEventListener(
      "pointermove",
      (e) => {
        puntero = { x: e.clientX, y: e.clientY }
      },
      { passive: true },
    )
  }
  window.addEventListener("sofi:tocar", () => {
    if (place?.juego) sofi.tocar()
  })
  document.addEventListener("pointerdown", (e) => {
    if (quieta || !place?.juego || radio < 4) return
    const dx = e.clientX - pos.x
    const dy = e.clientY - pos.y
    if (Math.hypot(dx, dy) < radio * 1.3) sofi.tocar()
  })

  // ---------------------------------------------------------------- lugar activo
  // El lugar más cerca del centro de la pantalla, entre los que se ven.
  const choose = (): { l: Place; r: DOMRect } | null => {
    let mejor: { l: Place; r: DOMRect } | null = null
    let dist = Number.POSITIVE_INFINITY
    const center = height * 0.5
    for (const l of places) {
      const r = l.el.getBoundingClientRect()
      if (r.width === 0 || r.bottom < height * 0.06 || r.top > height * 0.94) continue
      if (getComputedStyle(l.el).visibility === "hidden") continue
      const cy = r.top + r.height / 2
      // Un poco de preferencia por el que ya está activo: no salta de uno a otro.
      const d = Math.abs(cy - center) - (l === place ? height * 0.12 : 0)
      if (d < dist) {
        dist = d
        mejor = { l, r }
      }
    }
    return mejor
  }

  // ---------------------------------------------------------------- bucle
  let last = performance.now()
  let lentos = 0
  let visible = true
  document.addEventListener("visibilitychange", () => {
    visible = document.visibilityState === "visible"
    last = performance.now()
  })
  let scrolleo = true
  window.addEventListener("scroll", () => (scrolleo = true), { passive: true })

  const cuadro = (ahora: number) => {
    if (off) return
    requestAnimationFrame(cuadro)
    if (!visible) return
    let dt = Math.min((ahora - last) / 1000, 1 / 20)
    // La calidad baja sola si los cuadros se atrasan seguido.
    if (ahora - last > 24 && radio > 2) lentos++
    else lentos = Math.max(0, lentos - 0.25)
    if (lentos > 40 && dprTope > 1) {
      dprTope = Math.max(1, dprTope - 0.25)
      lentos = 0
      medir()
    }
    last = ahora
    if (quieta && !scrolleo && !sucio) return
    if (quieta) dt = 1
    scrolleo = false

    const active = choose()
    const exchange = active?.l !== place
    place = active?.l ?? null
    if (active) {
      const r = active.r
      const tx = r.left + r.width / 2
      const ty = r.top + r.height / 2
      radioMeta = (Math.min(r.width, r.height) / 2) * active.l.escala * 2
      if (primera || quieta) {
        pos.x = tx
        pos.y = ty
        pos.vx = pos.vy = 0
        primera = false
      } else {
        // Resorte: sigue al lugar de cerca; al cambiar de lugar, vuela.
        const k = exchange ? 70 : 160
        const c = 2 * Math.sqrt(k) * 0.82
        pos.vx += (k * (tx - pos.x) - c * pos.vx) * dt
        pos.vy += (k * (ty - pos.y) - c * pos.vy) * dt
        pos.x += pos.vx * dt
        pos.y += pos.vy * dt
      }
      if (exchange && !quieta) aplasta.v -= 2.2
    } else {
      radioMeta = 0
    }

    // El tamaño, también con resorte (aparece con un pop).
    if (quieta) {
      radio = radioMeta
    } else {
      const k = 110
      radioV += (k * (radioMeta - radio) - 2 * Math.sqrt(k) * 0.6 * radioV) * dt
      radio = Math.max(0, radio + radioV * dt)
    }

    if (radio < 0.6 && radioMeta === 0) {
      if (dibujada) {
        renderer.clear()
        dibujada = false
      }
      sucio = false
      radio = 0
      radioV = 0
      return
    }
    sucio = false
    dibujada = true

    // Ánimo: el humor del lugar, o el que fijó la escena.
    const h = place ? MOOD[moodOf.get(place.el) ?? place.humor] : MOOD.atenta
    const suav = quieta ? 1 : 1 - Math.exp(-dt * 7)
    animo.feliz += (h.feliz - animo.feliz) * suav
    animo.decidida += (h.decidida - animo.decidida) * suav
    animo.brillo *= quieta ? 0 : Math.exp(-dt * 3)

    // Aplastarse: resorte.
    if (!quieta) {
      const k = 260
      aplasta.v += (-k * (aplasta.s - 1) - 2 * Math.sqrt(k) * 0.25 * aplasta.v) * dt
      aplasta.s += aplasta.v * dt
    }
    const s = Math.min(Math.max(aplasta.s, 0.6), 1.45)
    uniforms.uAplasta.value.set(1 / Math.sqrt(s), s)

    // Estirarse con la velocidad del vuelo.
    const vel = Math.hypot(pos.vx, pos.vy)
    const est = quieta ? 0 : Math.min(vel / 4000, 0.28)
    if (vel > 1) uniforms.uEstira.value.set(pos.vx / vel, -pos.vy / vel, est)
    else uniforms.uEstira.value.z = 0

    // Mirar: al foco de la escena, al puntero o un poco al frente.
    const objetivo = foco ?? puntero
    if (objetivo && !quieta) {
      const dx = (objetivo.x - pos.x) / Math.max(radio * 4, 200)
      const dy = (objetivo.y - pos.y) / Math.max(radio * 4, 200)
      mira.tx = Math.max(-1, Math.min(1, dx))
      mira.ty = Math.max(-1, Math.min(1, -dy))
    } else if (!quieta) {
      mira.tx = Math.sin(ahora / 2100) * 0.35
      mira.ty = Math.sin(ahora / 2900) * 0.2
    } else {
      mira.tx = 0.15
      mira.ty = 0.05
    }
    const sm = quieta ? 1 : 1 - Math.exp(-dt * 6)
    mira.x += (mira.tx - mira.x) * sm
    mira.y += (mira.ty - mira.y) * sm
    uniforms.uMira.value.set(mira.x, mira.y)
    rot.x += (-mira.y * 0.2 - rot.x) * sm
    rot.y += (mira.x * 0.26 - rot.y) * sm

    // Parpadeo.
    if (!quieta) {
      proximoParpadeo -= dt
      if (proximoParpadeo <= 0) {
        parpadeo = 1
        proximoParpadeo = 2.2 + Math.random() * 3.2
        if (Math.random() < 0.2) proximoParpadeo = 0.22 // a veces dos seguidos
      }
      parpadeo = Math.max(0, parpadeo - dt * 7.5)
      uniforms.uParpadeo.value = 1 - Math.sin(parpadeo * Math.PI)
      proximoSalto -= dt
      if (proximoSalto <= 0 && salto === 0) {
        salto = 1
        aplasta.v -= 2.6
        proximoSalto = 5 + Math.random() * 4
      }
      if (salto > 0) salto = Math.max(0, salto - dt * 1.7)
      colita = Math.max(0, colita - dt * 0.7)
      if (giro > 0) giro = Math.max(0, giro - dt * 1.4)
    }

    uniforms.uTiempo.value = quieta ? 1.2 : ahora / 1000
    uniforms.uColita.value = Math.min(1, colita)
    uniforms.uFeliz.value = animo.feliz
    uniforms.uDecidida.value = animo.decidida
    uniforms.uBrillo.value = animo.brillo

    // El saltito: una parábola que empieza después del aplastón.
    const subida = salto > 0 && salto < 0.82 ? Math.sin((salto / 0.82) * Math.PI) : 0
    if (salto > 0 && salto < 0.06) aplasta.v -= 1.2
    malla.position.set(pos.x - width / 2, height / 2 - pos.y + subida * radio * 0.28, 0)
    malla.scale.setScalar(radio)
    // Se mece, y al festejar da una vuelta entera (con frenada suave).
    const loop = giro > 0 ? (1 - (1 - (1 - giro)) ** 3) * Math.PI * 2 : 0
    malla.rotation.set(rot.x, rot.y + loop, quieta ? 0 : Math.sin(ahora / 1500) * 0.09)
    aura.position.set(malla.position.x, malla.position.y - radio * 0.1, -400)
    aura.scale.setScalar(radio * 4.2)
    auraU.uFuerza.value = 0.28 + animo.brillo * 0.5 + animo.feliz * 0.08

    renderer.render(scene, camera)
  }
  requestAnimationFrame(cuadro)

  const sofi: Sofi = {
    humor(el, mood) {
      moodOf.set(el, mood)
      scrolleo = true
    },
    mirar(dot) {
      foco = dot
    },
    hablar() {
      if (quieta) return
      colita = 1.6
    },
    festejar() {
      if (quieta) return
      animo.brillo = 1
      aplasta.v += 3.4
      giro = 1
      salto = 1
    },
    tocar() {
      if (quieta) return
      aplasta.v -= 4.5
      animo.brillo = Math.max(animo.brillo, 0.6)
      parpadeo = 1
    },
  }
  return sofi
}
