// Sofi en su moto de reparto, para la página donde la clienta sigue su entrega (ADR 0252): el globo
// de vidrio de la web (`sofi-shader.ts`) montado en una moto hecha con piezas de three.js, con la
// caja, el halo y las luces del color de la tienda. Rueda en su sitio y cada tanto mira a quien la
// ve; si la tocan, se aplasta y rebota.
//
// Se carga aparte, solo cuando hay un pedido en camino. Cuida el celular: no dibuja fuera de la
// pantalla ni con la pestaña escondida, y al quitarla suelta el contexto WebGL. Con «reducir
// movimiento» es una sola pose.
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  IcosahedronGeometry,
  type Material,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from "three"
import { channelsOf, type SofiPalette } from "../lib/sofi-palette"
import {
  glowFragment,
  glowVertex,
  paintSofi,
  STUDIO,
  sofiFragment,
  sofiUniforms,
  sofiVertex,
} from "./sofi-shader"

/** La pintura de la moto, con la misma luz de estudio que refleja el vidrio. */
const paintVertex = /* glsl */ `
varying vec3 vN; varying vec3 vV; varying float vHeight;
void main() {
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = -mv.xyz;
  vHeight = (modelMatrix * vec4(position, 1.0)).y;
  gl_Position = projectionMatrix * mv;
}
`
const paintFragment = /* glsl */ `
precision highp float;
uniform vec3 uColor; uniform float uGloss; uniform float uMetal;
varying vec3 vN; varying vec3 vV; varying float vHeight;
${STUDIO}
void main() {
  vec3 N = normalize(vN); vec3 V = normalize(vV);
  float nv = clamp(dot(N, V), 0.0, 1.0);
  vec3 L = normalize(vec3(-0.45, 0.65, 0.6));
  float dif = max(dot(N, L), 0.0);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 base = uColor * (0.36 + 0.3 * hemi + 0.5 * dif);
  base += uColor * uBounce * max(-N.y, 0.0) * 0.3;
  vec3 R = reflect(-V, N);
  float fres = 0.05 + 0.95 * pow(1.0 - nv, 4.0);
  vec3 refl = estudio(R) * mix(vec3(1.0), uColor * 1.4, uMetal);
  vec3 col = mix(base, refl, clamp(mix(fres, 0.72, uMetal) * uGloss, 0.0, 1.0));
  float spec = pow(max(dot(R, L), 0.0), mix(14.0, 90.0, uGloss));
  col += vec3(1.0) * spec * uGloss * 0.8;
  col *= mix(0.5, 1.0, smoothstep(0.0, 0.75, vHeight));
  gl_FragColor = vec4(col, 1.0);
}
`

// Medidas de la escena (x: adelante, y: arriba, z: hacia quien mira).
const WHEEL = 0.36
const BACK = -1.2
const FRONT = 1.45
const SOFI_X = -0.2
const SOFI_Y = 1.91
/** Montada va un poco más chica que sola: se le ve la colita. */
const SOFI_SIZE = 0.88
/** El bucle de «en camino» dura cuatro meneos de la colita. */
const PERIOD = (2 * Math.PI * 4) / 11
const BEAT = (2 * Math.PI) / PERIOD

const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const blink = (since: number) =>
  since > 0 && since < 0.14 ? 1 - Math.sin((Math.PI * since) / 0.14) : 1

/**
 * La pose en el segundo `t`: todo sale del tiempo. `still` es la de «reducir movimiento», tomada
 * mientras mira a quien la ve.
 */
function pose(t: number, still: boolean) {
  const { sin } = Math
  const cycle = still ? PERIOD : 2 * PERIOD
  const f = (t % cycle) / cycle
  // Cuánto está mirando a quien la ve, feliz.
  const glance = still
    ? step(0.42, 0.56, f) * (1 - step(0.8, 0.94, f))
    : step(0.6, 0.67, f) * (1 - step(0.86, 0.93, f))
  return {
    wheel: -3 * BEAT * t,
    heave: 0.018 * sin(3 * BEAT * t) + 0.012 * sin(5 * BEAT * t + 1),
    pitch: 0.012 * sin(2 * BEAT * t + 0.5),
    bob: 0.02 * sin(3 * BEAT * t + 2.4),
    squash: 1 + 0.035 * sin(3 * BEAT * t + 2),
    lean: -0.1 + 0.02 * sin(2 * BEAT * t) + 0.06 * glance,
    yaw: 0.42 - 0.16 * glance,
    lookX: 0.85 - 1.15 * glance,
    blink: blink((t % cycle) - cycle * (still ? 0.46 : 0.62)),
    happy: glance,
    distance: (9 / PERIOD) * t,
    smoke: (2 / PERIOD) * t,
  }
}

/** Suaviza las normales de una pieza extruida: sin esto se ve facetada en los reflejos. */
function smooth(geometry: BufferGeometry, degrees = 50): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  const position = flat.getAttribute("position")
  const count = position.count
  const faces: Vector3[] = []
  const shared = new Map<string, number[]>()
  for (let i = 0; i < count; i += 3) {
    const corners = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, i + k))
    const [a, b, c] = corners as [Vector3, Vector3, Vector3]
    const face = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a))
    corners.forEach((corner, k) => {
      faces[i + k] = face
      const key = corner
        .toArray()
        .map((v) => Math.round(v * 2000))
        .join(",")
      const list = shared.get(key)
      if (list) list.push(i + k)
      else shared.set(key, [i + k])
    })
  }
  const normals = new Float32Array(count * 3)
  const limit = Math.cos((degrees * Math.PI) / 180)
  const sum = new Vector3()
  for (const list of shared.values())
    for (const i of list) {
      const own = faces[i] as Vector3
      sum.set(0, 0, 0)
      for (const j of list) {
        const other = faces[j] as Vector3
        const size = own.length() * other.length()
        if (size > 0 && own.dot(other) / size > limit) sum.add(other)
      }
      sum.normalize().toArray(normals, i * 3)
    }
  flat.setAttribute("normal", new BufferAttribute(normals, 3))
  return flat
}

/** Un rectángulo de esquinas redondas. */
const rounded = (x0: number, y0: number, x1: number, y1: number, r: number) => (s: Shape) => {
  s.moveTo(x0 + r, y0)
  s.lineTo(x1 - r, y0)
  s.quadraticCurveTo(x1, y0, x1, y0 + r)
  s.lineTo(x1, y1 - r)
  s.quadraticCurveTo(x1, y1, x1 - r, y1)
  s.lineTo(x0 + r, y1)
  s.quadraticCurveTo(x0, y1, x0, y1 - r)
  s.lineTo(x0, y0 + r)
  s.quadraticCurveTo(x0, y0, x0 + r, y0)
}

export type ScooterLook = {
  palette: SofiPalette
  /** Las letras de la etiqueta de la caja. */
  initials: string
}

export type CourierScooter = {
  /** Otro color u otras letras: solo redibuja si cambió algo. */
  paint(look: ScooterLook): void
  destroy(): void
}

/**
 * Dibuja la moto dentro de `host`, que le da el tamaño. Sin WebGL, o si el dibujo no compila,
 * lanza un error y no deja nada; si el celular le quita el contexto después, avisa con `onLost`.
 */
export function createCourierScooter(
  host: HTMLElement,
  first: ScooterLook,
  onLost: () => void,
): CourierScooter {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches
  const phone = matchMedia("(max-width: 767px)").matches
  const canvas = document.createElement("canvas")
  canvas.setAttribute("aria-hidden", "true")
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    // Sin aceleración, animarla con el procesador gasta el celular: es un adorno, no se muestra.
    failIfMajorPerformanceCaveat: true,
  })
  renderer.setClearColor(0x000000, 0)
  let broken = false
  renderer.debug.onShaderError = () => {
    broken = true
  }

  const scene = new Scene()
  const camera = new PerspectiveCamera(22, 4 / 3, 0.1, 100)
  camera.position.set(0.7, 2.1, 10.5)
  camera.lookAt(-0.12, 1.5, 0)

  const uniforms = sofiUniforms(still, first.palette)
  const sofi = new Mesh(
    new IcosahedronGeometry(1, phone ? 28 : 40),
    new ShaderMaterial({
      vertexShader: sofiVertex,
      fragmentShader: sofiFragment,
      uniforms,
      transparent: true,
      depthWrite: true,
    }),
  )
  sofi.renderOrder = 5
  sofi.scale.setScalar(SOFI_SIZE)

  const toneOf = (color: string) => new Vector3(...channelsOf(color))
  const paint = (color: Vector3, gloss: number, metal = 0) =>
    new ShaderMaterial({
      vertexShader: paintVertex,
      fragmentShader: paintFragment,
      uniforms: {
        uColor: { value: color },
        uGloss: { value: gloss },
        uMetal: { value: metal },
        // La misma luz del vidrio: cambia con la paleta.
        uFloor: uniforms.uFloor,
        uBounce: uniforms.uBounce,
      },
    })
  const glow = (color: [number, number, number], additive = false) => {
    const own = {
      uColor: { value: new Vector3(...color) },
      uFuerza: { value: 0 },
      uPre: { value: additive ? 1 : 0 },
    }
    const spot = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        vertexShader: glowVertex,
        fragmentShader: glowFragment,
        transparent: true,
        depthWrite: false,
        blending: additive ? AdditiveBlending : NormalBlending,
        uniforms: own,
      }),
    )
    return Object.assign(spot, { own })
  }
  const mesh = (geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0) => {
    const m = new Mesh(geometry, material)
    m.position.set(x, y, z)
    return m
  }
  const extrude = (draw: (s: Shape) => void, width: number, bevel: number, material: Material) => {
    const shape = new Shape()
    draw(shape)
    const geometry = new ExtrudeGeometry(shape, {
      depth: width - 2 * bevel,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 5,
      curveSegments: 24,
      steps: 1,
    })
    geometry.translate(0, 0, -(width - 2 * bevel) / 2)
    const smoothed = smooth(geometry)
    if (smoothed !== geometry) geometry.dispose()
    return new Mesh(smoothed, material)
  }
  const tube = (
    from: [number, number, number],
    to: [number, number, number],
    radius: number,
    material: Material,
  ) => {
    const a = new Vector3(...from)
    const direction = new Vector3(...to).sub(a)
    const m = new Mesh(new CylinderGeometry(radius, radius, direction.length(), 20), material)
    m.position.copy(a).addScaledVector(direction, 0.5)
    m.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize())
    return m
  }

  // ---------------------------------------------------------------- la moto
  const cream = paint(toneOf("#f3ece4"), 0.8)
  const leather = paint(toneOf("#2b1f19"), 0.35)
  const rubber = paint(toneOf("#201c1a"), 0.22)
  const chrome = paint(toneOf("#d8d2cc"), 0.95, 1)
  const steel = paint(toneOf("#4a4541"), 0.8, 1)
  // Los dos tonos de la tienda: `colorize` los llena y los cambia.
  const storeTone = new Vector3()
  const storeDeepTone = new Vector3()
  const storePaint = paint(storeTone, 0.75)
  const storeDeepPaint = paint(storeDeepTone, 0.6)

  const bike = new Group()
  bike.rotation.y = -0.3
  const rolling = new Group() // lo que no tiene suspensión
  const chassis = new Group()
  bike.add(rolling, chassis)
  scene.add(bike)

  const wheel = (x: number) => {
    const g = new Group()
    g.position.set(x, WHEEL, 0)
    g.add(new Mesh(new TorusGeometry(0.262, 0.1, 16, 44), rubber))
    const rim = new Mesh(new CylinderGeometry(0.2, 0.2, 0.11, 36), chrome)
    rim.rotation.x = Math.PI / 2
    g.add(rim)
    for (let i = 0; i < 5; i++) {
      const angle = (i * 2 * Math.PI) / 5
      const hole = mesh(
        new CylinderGeometry(0.048, 0.048, 0.125, 16),
        rubber,
        Math.cos(angle) * 0.118,
        Math.sin(angle) * 0.118,
      )
      hole.rotation.x = Math.PI / 2
      g.add(hole)
    }
    const axle = new Mesh(new CylinderGeometry(0.055, 0.055, 0.15, 20), storePaint)
    axle.rotation.x = Math.PI / 2
    g.add(axle)
    rolling.add(g)
    return g
  }
  const wheels = [wheel(BACK), wheel(FRONT)]
  const fender = mesh(new TorusGeometry(0.445, 0.065, 12, 28, 2.3), storePaint, FRONT, WHEEL)
  fender.rotation.z = 0.5
  fender.scale.z = 2.6
  rolling.add(fender)
  for (const z of [-0.15, 0.15]) rolling.add(tube([FRONT, WHEEL, z], [1.2, 1.2, z], 0.045, steel))

  // El cuerpo: la cola bajo el asiento y el piso, en una pieza con bisel.
  chassis.add(
    extrude(
      (s) => {
        s.moveTo(-1.6, 0.7)
        s.quadraticCurveTo(-1.66, 0.8, -1.5, 0.84)
        s.quadraticCurveTo(-0.8, 0.98, -0.05, 0.9)
        s.quadraticCurveTo(0.12, 0.86, 0.14, 0.62)
        s.quadraticCurveTo(0.15, 0.42, 0.32, 0.42)
        s.lineTo(0.95, 0.42)
        s.lineTo(1.0, 0.27)
        s.lineTo(0.0, 0.27)
        s.quadraticCurveTo(-0.35, 0.27, -0.6, 0.46)
        s.quadraticCurveTo(-1.0, 0.66, -1.58, 0.69)
      },
      0.5,
      0.07,
      cream,
    ),
  )
  // El escudo de adelante.
  chassis.add(
    extrude(
      (s) => {
        s.moveTo(0.84, 0.3)
        s.lineTo(1.08, 1.36)
        s.quadraticCurveTo(1.12, 1.5, 1.24, 1.46)
        s.quadraticCurveTo(1.35, 1.4, 1.31, 1.24)
        s.lineTo(1.13, 0.4)
        s.quadraticCurveTo(1.08, 0.27, 0.95, 0.27)
      },
      0.66,
      0.07,
      cream,
    ),
  )
  // El asiento.
  chassis.add(
    extrude(
      (s) => {
        s.moveTo(-0.92, 0.97)
        s.quadraticCurveTo(-0.4, 1.0, 0.12, 0.92)
        s.quadraticCurveTo(0.2, 0.99, 0.1, 1.05)
        s.quadraticCurveTo(-0.4, 1.14, -0.9, 1.09)
        s.quadraticCurveTo(-0.98, 1.03, -0.93, 0.98)
      },
      0.44,
      0.05,
      leather,
    ),
  )
  // La caja de reparto, del color de la tienda, con su tapa y su etiqueta.
  chassis.add(extrude(rounded(-2.1, 0.97, -1.2, 1.7, 0.1), 0.72, 0.06, storePaint))
  chassis.add(extrude(rounded(-2.15, 1.47, -1.15, 1.52, 0.02), 0.82, 0.02, storeDeepPaint))
  chassis.add(mesh(new BoxGeometry(1.1, 0.07, 0.5), steel, -1.6, 0.9))
  const paper = document.createElement("canvas")
  paper.width = paper.height = 256
  const label = new CanvasTexture(paper)
  label.colorSpace = SRGBColorSpace
  const sticker = mesh(
    new PlaneGeometry(0.36, 0.36),
    new MeshBasicMaterial({ map: label, transparent: true }),
    -1.65,
    1.2,
    0.423,
  )
  chassis.add(sticker)
  // El manubrio, el faro, el escape y la luz de atrás.
  chassis.add(tube([1.2, 1.15, 0], [1.08, 1.66, 0], 0.055, steel))
  chassis.add(tube([1.08, 1.68, -0.5], [1.08, 1.68, 0.5], 0.035, chrome))
  for (const z of [-0.43, 0.43])
    chassis.add(tube([1.08, 1.68, z - 0.1], [1.08, 1.68, z + 0.1], 0.056, rubber))
  const cowl = mesh(new SphereGeometry(1, 24, 16), cream, 1.1, 1.66)
  cowl.scale.set(0.2, 0.13, 0.27)
  const lamp = mesh(
    new SphereGeometry(0.125, 24, 16),
    new MeshBasicMaterial({ color: 0xfff3d2 }),
    1.33,
    1.28,
  )
  lamp.scale.set(0.45, 1, 1)
  const ring = mesh(new TorusGeometry(0.13, 0.022, 10, 28), chrome, 1.34, 1.28)
  ring.rotation.y = Math.PI / 2
  chassis.add(cowl, lamp, ring)
  chassis.add(tube([-0.7, 0.36, 0.31], [-1.55, 0.45, 0.31], 0.075, steel))
  chassis.add(
    mesh(new SphereGeometry(0.06, 16, 12), new MeshBasicMaterial({ color: 0xff3b30 }), -1.66, 0.79),
  )

  // Sofi, montada: se sienta sobre el asiento y mira a quien la ve.
  const halo = glow(first.palette.bounce, true)
  halo.position.set(SOFI_X, SOFI_Y - 0.1, -0.9)
  halo.scale.setScalar(4.2)
  halo.renderOrder = 2
  chassis.add(halo, sofi)

  // El piso: la sombra, las líneas de velocidad y el humo.
  const shadow = glow([0.1, 0.06, 0.04])
  shadow.rotation.x = -Math.PI / 2
  shadow.position.set(0.05, 0.012, 0)
  shadow.scale.set(4.6, 1.7, 1)
  shadow.renderOrder = 0
  shadow.own.uFuerza.value = 0.3
  bike.add(shadow)
  // Cada línea: altura, profundidad, largo, velocidad y en qué punto empieza.
  const lines = (
    [
      [0.05, 0.75, 1.5, 1, 0.1],
      [0.09, -0.7, 1.1, 2, 0.45],
      [0.04, 0.2, 0.8, 1, 0.7],
      [0.6, -1.0, 1.3, 2, 0.25],
      [1.15, -1.1, 0.9, 1, 0.55],
      [1.7, -1.2, 1.2, 2, 0.85],
      [0.07, 1.0, 0.7, 2, 0.95],
      [2.3, -1.3, 0.8, 1, 0.35],
    ] as const
  ).map(([y, z, length, speed, phase]) => {
    const line = glow(first.palette.bounce)
    line.renderOrder = 1
    line.scale.set(length * 1.2, 0.035, 1)
    scene.add(line)
    return { line, y, z, speed, phase }
  })
  const smoke = [0, 1, 2, 3].map((i) => {
    const puff = glow([0.72, 0.69, 0.66])
    puff.renderOrder = 6
    bike.add(puff)
    return { puff, phase: i / 4 }
  })

  // ---------------------------------------------------------------- color y letras
  let look = first
  function sticks() {
    const g = paper.getContext("2d")
    if (!g) return
    g.clearRect(0, 0, 256, 256)
    g.fillStyle = "#ffffff"
    g.beginPath()
    g.roundRect(8, 8, 240, 240, 56)
    g.fill()
    g.fillStyle = look.palette.color
    const two = Array.from(look.initials).length > 1
    g.font = `800 ${two ? 120 : 170}px "Geist Variable", Geist, system-ui, Arial, sans-serif`
    g.textAlign = "center"
    g.textBaseline = "middle"
    g.fillText(look.initials, 128, two ? 138 : 132)
    label.needsUpdate = true
  }
  function colorize() {
    const { palette } = look
    paintSofi(uniforms, palette)
    storeTone.fromArray(channelsOf(palette.color))
    storeDeepTone.copy(storeTone).multiplyScalar(0.7)
    for (const spot of [halo, ...lines.map((l) => l.line)])
      spot.own.uColor.value.fromArray(palette.bounce)
    sticks()
  }

  // ---------------------------------------------------------------- el movimiento
  const started = performance.now()
  let touched = -10
  function draw() {
    const now = performance.now() / 1000
    const t = still ? 0.66 * PERIOD : now - started / 1000
    const p = pose(t, still)
    // El toque: se aplasta y rebota, con un parpadeo.
    const since = still ? -1 : now - touched
    const jolt = since >= 0 && since < 2 ? Math.exp(-5 * since) * Math.sin(13 * since) : 0
    const squash = Math.min(1.45, Math.max(0.6, p.squash - 0.2 * jolt))
    chassis.position.y = p.heave
    chassis.rotation.z = p.pitch
    for (const w of wheels) w.rotation.z = p.wheel
    sofi.position.set(SOFI_X, SOFI_Y + p.bob + (squash - 1) * 0.93 * SOFI_SIZE, 0)
    sofi.rotation.set(0, p.yaw - bike.rotation.y, p.lean)
    uniforms.uAplasta.value.set(1 / Math.sqrt(squash), squash)
    uniforms.uTiempo.value = still ? 1.2 : now
    uniforms.uColita.value = 0.55
    uniforms.uMira.value.set(p.lookX, 0.05)
    uniforms.uParpadeo.value =
      since >= 0 && since < 0.14 ? Math.min(p.blink, blink(since)) : p.blink
    uniforms.uFeliz.value = p.happy
    uniforms.uBrillo.value = since >= 0 ? 0.6 * Math.exp(-3 * since) : 0
    halo.own.uFuerza.value = 0.28 + uniforms.uBrillo.value * 0.5 + p.happy * 0.08
    const span = 9
    for (const { line, y, z, speed, phase } of lines) {
      const x = ((((phase * span - speed * p.distance) % span) + span) % span) - span / 2
      line.position.set(x - 0.4, y, z)
      line.own.uFuerza.value = 0.75 * Math.max(0, 1 - Math.abs(x) / (span / 2)) ** 0.8
    }
    for (const { puff, phase } of smoke) {
      const age = (((p.smoke + phase) % 1) + 1) % 1
      puff.position.set(-1.66 - age * 1.25, 0.45 + 0.24 * age, 0.31)
      puff.scale.setScalar(0.12 + 0.34 * age)
      puff.own.uFuerza.value = 0.34 * (1 - age) * step(0, 0.12, age)
    }
    renderer.render(scene, camera)
  }

  /** Suelta la tarjeta gráfica: geometrías, materiales, la textura y el contexto. */
  function release() {
    scene.traverse((node) => {
      if (!(node instanceof Mesh)) return
      node.geometry.dispose()
      for (const material of [node.material].flat()) material.dispose()
    })
    label.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }

  function resize() {
    const width = Math.max(2, host.clientWidth)
    const height = Math.max(2, host.clientHeight)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  // El primer cuadro, antes de ponerlo en la página: si algo no compila, no queda nada.
  try {
    resize()
    colorize()
    draw()
    if (broken) throw new Error("No se pudo preparar el dibujo de la moto.")
  } catch (error) {
    release()
    throw error
  }
  host.append(canvas)

  // ---------------------------------------------------------------- cuándo se dibuja
  let onScreen = true
  let gone = false
  let frame = 0
  const seen = () => !gone && onScreen && !document.hidden
  /** Un cuadro si se ve; con movimiento, pide el siguiente. */
  function tick() {
    frame = 0
    if (!seen()) return
    draw()
    if (!still) frame = requestAnimationFrame(tick)
  }
  const wake = () => {
    if (!seen()) {
      cancelAnimationFrame(frame)
      frame = 0
    } else if (!frame) frame = requestAnimationFrame(tick)
  }
  const watcher = new IntersectionObserver((entries) => {
    onScreen = entries.at(-1)?.isIntersecting ?? false
    wake()
  })
  watcher.observe(host)
  const sizes = new ResizeObserver(() => {
    resize()
    // Cambiar el tamaño borra el lienzo: se dibuja otra vez.
    if (seen()) draw()
  })
  sizes.observe(host)
  document.addEventListener("visibilitychange", wake)
  const touch = () => {
    touched = performance.now() / 1000
  }
  host.addEventListener("pointerdown", touch)
  const lost = () => {
    destroy()
    onLost()
  }
  canvas.addEventListener("webglcontextlost", lost)
  // La letra de la etiqueta puede llegar después del primer cuadro.
  void document.fonts?.ready.then(() => {
    if (gone) return
    sticks()
    wake()
  })
  wake()

  function destroy() {
    if (gone) return
    gone = true
    cancelAnimationFrame(frame)
    watcher.disconnect()
    sizes.disconnect()
    document.removeEventListener("visibilitychange", wake)
    host.removeEventListener("pointerdown", touch)
    canvas.removeEventListener("webglcontextlost", lost)
    release()
  }

  return {
    paint(next) {
      if (gone) return
      if (next.palette.color === look.palette.color && next.initials === look.initials) return
      look = next
      colorize()
      wake()
    },
    destroy,
  }
}
