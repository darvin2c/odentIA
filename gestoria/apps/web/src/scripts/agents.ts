// El movimiento de las páginas de los agentes (web v5): Sofi (/sofi) y Argos (/argos). Usan las
// escenas del Inicio (inicio.ts) y suman las suyas. Con «reducir movimiento» nada se fija ni se
// mueve: la página ya está completa (agentes.css) y Sofi queda quieta en su lugar.
import { gsap } from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { loadSofi, liveChat, closing, mapa, prepareScroll, drawMap, sale } from "./home"
import { desde, reduceMotion } from "./site"
import type { Sofi } from "./sofi"

gsap.registerPlugin(ScrollTrigger)

const $ = <T extends Element = HTMLElement>(s: string, raiz: ParentNode = document) =>
  raiz.querySelector<T>(s)
const $$ = <T extends Element = HTMLElement>(s: string, raiz: ParentNode = document) => [
  ...raiz.querySelectorAll<T>(s),
]
const center = (el: Element) => {
  const r = el.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

/** La entrada del héroe de un agente: las líneas del título, el texto y su escena. */
function entry(scene: string) {
  gsap
    .timeline({ defaults: { ease: "expo.out" } })
    .from(
      ".ag-heroe__h .linea > span",
      { yPercent: 115, rotate: 3, duration: 1.4, stagger: 0.1 },
      0.1,
    )
    .from("[data-entra]", { y: 24, opacity: 0, duration: 1.2, stagger: 0.08 }, 0.35)
    // Sin dejar transform al final: así los chats que le llegan pueden ir delante de Sofi.
    .from(scene, { scale: 0.85, opacity: 0, duration: 1.6, clearProps: "transform,opacity" }, 0.2)
  gsap.to(".ag-heroe__texto", {
    yPercent: -12,
    opacity: 0.4,
    ease: "none",
    scrollTrigger: { trigger: "[data-ag-heroe]", start: "top top", end: "bottom top", scrub: true },
  })
}

/** Los chats que le llegan a Sofi en el héroe: entran uno por uno y ella los mira. */
function llegan(sofi: Sofi) {
  const items = $$("[data-llega]")
  if (!items.length) return
  gsap.set(items, { opacity: 0, scale: 0.8, y: 20 })
  const tl = gsap.timeline({ repeat: -1, delay: 1.2 })
  for (const it of items) {
    tl.to(it, { opacity: 1, scale: 1, y: 0, duration: 0.6, ease: "back.out(1.8)" })
    tl.call(() => {
      sofi.mirar(center(it))
      sofi.hablar()
    })
    tl.to({}, { duration: 1.6 })
  }
  tl.call(() => sofi.mirar(null))
  tl.to(items, { opacity: 0, y: -14, duration: 0.5, stagger: 0.08 }, "+=1.5")
  ScrollTrigger.create({
    trigger: "[data-ag-heroe]",
    start: "top bottom",
    end: "bottom top",
    onToggle: (st) => {
      if (st.isActive) tl.resume()
      else tl.pause()
    },
  })
}

/** Su oficio: las tarjetas pasan de costado mientras la sección se queda fija (en computadora). */
function oficio() {
  const pin = $("[data-oficio-pin]")
  const pista = $("[data-oficio-pista]")
  if (!pin || !pista) return
  ScrollTrigger.matchMedia({
    "(min-width: 1024px)": () => {
      const largo = () => Math.max(0, pista.scrollWidth - window.innerWidth + 80)
      gsap.to(pista, {
        x: () => -largo(),
        ease: "none",
        scrollTrigger: {
          trigger: pin,
          start: "top top",
          end: () => `+=${largo()}`,
          pin: true,
          scrub: 0.6,
          invalidateOnRefresh: true,
        },
      })
    },
    "(max-width: 1023px)": () => {
      gsap.from($$(".oficio__tarjeta", pista), {
        y: 50,
        opacity: 0,
        duration: 1,
        stagger: 0.1,
        ease: "expo.out",
        scrollTrigger: { trigger: pista, start: desde("top 80%") },
      })
    },
  })
}

/** La regla grande: el precio baja hasta lo que pide la clienta, choca y rebota a la oferta. */
function rule(sofi: Sofi) {
  const g = $("[data-regla-g]")
  const dot = $("[data-regla-g-punto]")
  if (!g || !dot) return
  const sofiElement = $(".regla-g__sofi", g)
  gsap
    .timeline({ scrollTrigger: { trigger: g, start: desde("top 70%", "top 75%") } })
    .fromTo(dot, { left: "100%" }, { left: "34.5%", duration: 1.2, ease: "power2.in" })
    .call(() => {
      if (sofiElement) sofi.humor(sofiElement, "decidida")
      sofi.tocar()
    })
    .to(g, { x: -8, duration: 0.06, yoyo: true, repeat: 3 })
    .to(dot, { left: "69%", duration: 0.9, ease: "back.out(2.2)" })
    .call(() => {
      if (sofiElement) sofi.humor(sofiElement, "feliz")
      sofi.festejar()
    })
    .from(".regla-g__marca--oferta", { opacity: 0, duration: 0.5 }, "-=0.4")
}

export function startSofi() {
  const quieta = reduceMotion()
  const lineas = drawMap()
  const sofi = loadSofi(quieta)
  liveChat(sofi, quieta)
  if (quieta) return
  prepareScroll()
  entry(".ag-heroe__escena")
  llegan(sofi)
  oficio()
  mapa(sofi, lineas)
  sale(sofi)
  rule(sofi)
  gsap.from(".humor__cara", {
    y: 60,
    rotate: (i: number) => (i - 1) * 8,
    opacity: 0,
    duration: 1.2,
    stagger: 0.12,
    ease: "back.out(1.6)",
    scrollTrigger: { trigger: ".humores__lista", start: desde("top 80%") },
  })
  closing()
}

/** El radar del héroe: los avisos de Argos aparecen alrededor, uno por uno, en bucle. */
function radar() {
  const notices = $$("[data-aviso-r]")
  if (!notices.length) return
  gsap.set(notices, { opacity: 0, scale: 0.7 })
  const tl = gsap.timeline({ repeat: -1, delay: 1 })
  for (const a of notices) {
    tl.to(a, { opacity: 1, scale: 1, duration: 0.55, ease: "back.out(2)" })
    tl.fromTo($("i", a), { scale: 2.6, opacity: 0.2 }, { scale: 1, opacity: 1, duration: 0.6 }, "<")
    tl.to({}, { duration: 1.1 })
  }
  tl.to(notices, { opacity: 0, scale: 0.85, duration: 0.5, stagger: 0.06 }, "+=1.8")
  ScrollTrigger.create({
    trigger: "[data-ag-heroe]",
    start: "top bottom",
    end: "bottom top",
    onToggle: (st) => {
      if (st.isActive) tl.resume()
      else tl.pause()
    },
  })
}

/** Un día con Argos: la escena se queda fija y avanza hora por hora con el scroll. */
function day(sofi: Sofi) {
  const pin = $("[data-dia-pin]")
  if (!pin) return
  const events = $$("[data-evento]", pin)
  const time = $("[data-dia-hora]", pin)
  const avance = $("[data-dia-avance]", pin)
  const sofiEl = $(".dia__sofi", pin)
  // En el celular entran desde abajo: desde el costado sobresalían del borde mientras se movían.
  const oculto = window.innerWidth < 1024 ? { opacity: 0, y: 16 } : { opacity: 0, x: 40 }
  gsap.set(events, oculto)
  let seen = -1
  const show = (n: number) => {
    if (n === seen) return
    for (const [i, e] of events.entries()) {
      if (i <= n && i > seen)
        gsap.to(e, { opacity: 1, x: 0, y: 0, duration: 0.6, ease: "expo.out" })
      if (i > n && i <= seen) gsap.to(e, { ...oculto, duration: 0.3 })
      e.classList.toggle("es-ahora", i === n)
    }
    seen = n
    const e = events[n]
    if (!e) return
    if (time) time.textContent = $(".evento__hora", e)?.textContent ?? ""
    if (e.classList.contains("evento--sofi")) {
      if (sofiEl) sofi.humor(sofiEl, "atenta")
      sofi.hablar()
      sofi.mirar(center(e))
    } else {
      if (sofiEl) sofi.humor(sofiEl, "curiosa")
      sofi.mirar(center(e))
    }
  }
  show(0)
  const escritorio = window.innerWidth >= 1024
  ScrollTrigger.create({
    trigger: pin,
    start: "top top",
    end: () => `+=${window.innerHeight * (escritorio ? 3 : 3.4)}`,
    pin: true,
    anticipatePin: 1,
    invalidateOnRefresh: true,
    onUpdate: (st) => {
      const n = Math.min(events.length - 1, Math.floor(st.progress * events.length))
      show(n)
      if (avance) gsap.set(avance, { scaleX: st.progress })
    },
    onLeave: () => {
      if (sofiEl) sofi.humor(sofiEl, "feliz")
      sofi.festejar()
      sofi.mirar(null)
    },
  })
}

/** Lo que hace Argos: cada tarjeta con su animación al verse. */
function poderes() {
  const en = (sel: string) => ({ trigger: sel, start: desde("top 78%") })
  gsap.from(".poder", {
    y: 60,
    opacity: 0,
    duration: 1.1,
    stagger: 0.12,
    ease: "expo.out",
    scrollTrigger: en(".poderes__grilla"),
  })
  gsap.from(".poder__mensajes li", {
    x: -30,
    opacity: 0,
    duration: 0.7,
    stagger: 0.22,
    ease: "back.out(1.6)",
    scrollTrigger: en(".poder--vende"),
  })
  // El stock baja de 6 a 0, aparece «Reponer», entra mercadería y vuelve a 6.
  const n = $("[data-stock-n]")
  const barra = $("[data-stock-barra]")
  const reponer = $("[data-stock-reponer]")
  if (n && barra && reponer) {
    const v = { u: 6 }
    gsap.set(reponer, { opacity: 0, y: 10 })
    gsap
      .timeline({ repeat: -1, repeatDelay: 1.2, scrollTrigger: en(".poder--stock") })
      .to(v, {
        u: 0,
        duration: 2.4,
        ease: "steps(6)",
        onUpdate: () => {
          n.textContent = String(Math.round(v.u))
          barra.style.transform = `scaleX(${v.u / 6})`
        },
      })
      .to(reponer, { opacity: 1, y: 0, duration: 0.5, ease: "back.out(2)" })
      .to({}, { duration: 1.4 })
      .to(v, {
        u: 6,
        duration: 0.8,
        ease: "power2.out",
        onUpdate: () => {
          n.textContent = String(Math.round(v.u))
          barra.style.transform = `scaleX(${v.u / 6})`
        },
      })
      .to(reponer, { opacity: 0, y: -10, duration: 0.4 }, "<")
  }
  gsap.from("[data-barra]", {
    scaleX: 0,
    duration: 1.2,
    stagger: 0.12,
    ease: "expo.out",
    scrollTrigger: en(".poder--conoce"),
  })
  gsap.from(".toca li", {
    y: 30,
    opacity: 0,
    duration: 0.7,
    stagger: 0.18,
    ease: "back.out(1.6)",
    scrollTrigger: en(".poder--ordena"),
  })
}

/** Argos, Sofi y tu equipo: las líneas se dibujan entre los tres. */
function team() {
  const e = $("[data-equipo]")
  if (!e) return
  const apilado = window.innerWidth < 860
  gsap
    .timeline({ scrollTrigger: { trigger: e, start: desde("top 75%") } })
    .from($$(".equipo__agente", e), {
      y: 40,
      opacity: 0,
      duration: 0.9,
      stagger: 0.25,
      ease: "expo.out",
    })
    .from(
      "[data-equipo-linea]",
      { [apilado ? "scaleY" : "scaleX"]: 0, duration: 0.8, stagger: 0.25, ease: "power2.inOut" },
      "-=0.6",
    )
}

export function startArgos() {
  const quieta = reduceMotion()
  const sofi = loadSofi(quieta)
  if (quieta) return
  prepareScroll()
  entry("[data-radar-g]")
  radar()
  day(sofi)
  poderes()
  team()
  closing()
}

/** Dónde está un elemento en la página, sin contar las transformaciones. */
function onPage(el: HTMLElement) {
  let x = 0
  let y = 0
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) {
    x += e.offsetLeft
    y += e.offsetTop
  }
  return { x, y }
}

/**
 * El teléfono del héroe baja con el scroll hasta el teléfono de la venta, al lado de los capítulos,
 * y ahí se funde con él: es el mismo teléfono, que ahora muestra lo que pasa. Solo en computadora.
 */
function phoneTrip() {
  const fromPhone = document.querySelector<HTMLElement>(".p-heroe .p-cel")
  const untilPhone = document.querySelector<HTMLElement>(".venta__cel")
  const pin = document.querySelector<HTMLElement>("[data-venta-pin]")
  if (!fromPhone || !untilPhone || !pin || !window.matchMedia("(min-width: 1024px)").matches) return
  const hero = fromPhone.closest<HTMLElement>(".p-heroe")
  if (hero) hero.style.overflow = "visible"
  fromPhone.style.position = "relative"
  fromPhone.style.zIndex = "30"
  const delta = () => {
    const a = onPage(fromPhone)
    const b = onPage(untilPhone)
    return { x: b.x - a.x, y: b.y - a.y, s: untilPhone.offsetWidth / fromPhone.offsetWidth }
  }
  // Aquí el teléfono de la venta no tiene su propia entrada: llega con el del héroe.
  for (const t of gsap.getTweensOf(untilPhone)) {
    t.scrollTrigger?.kill()
    t.kill()
  }
  gsap.set(untilPhone, { clearProps: "transform,opacity" })
  gsap.set(fromPhone, { transformOrigin: "0 0" })
  gsap
    .timeline({
      scrollTrigger: {
        trigger: hero ?? fromPhone,
        start: "top top",
        endTrigger: pin,
        end: "top top",
        scrub: 0.6,
        invalidateOnRefresh: true,
      },
    })
    .fromTo(
      fromPhone,
      { x: 0, y: 0, scale: 1, rotate: 0 },
      {
        x: () => delta().x,
        y: () => delta().y,
        scale: () => delta().s,
        rotate: 0,
        ease: "power2.inOut",
        duration: 1,
      },
      0,
    )
    .to(fromPhone, { rotate: -4, duration: 0.5, ease: "sine.inOut", yoyo: true, repeat: 1 }, 0)
    .fromTo(untilPhone, { opacity: 0 }, { opacity: 1, duration: 0.12, ease: "none" }, 0.88)
    .to(fromPhone, { opacity: 0, duration: 0.12, ease: "none" }, 0.88)
}

/** Unas chispas naranjas que saltan alrededor de Sofi cuando festeja. */
function chispas(donde: HTMLElement) {
  for (let i = 0; i < 10; i++) {
    const c = document.createElement("span")
    c.className = "chispa"
    donde.append(c)
    const ang = (i / 10) * Math.PI * 2
    gsap.fromTo(
      c,
      { x: 0, y: 0, scale: 1, opacity: 1 },
      {
        x: Math.cos(ang) * (50 + Math.random() * 30),
        y: Math.sin(ang) * (50 + Math.random() * 30) - 20,
        scale: 0,
        opacity: 0,
        duration: 0.9,
        delay: 0.45,
        ease: "power3.out",
        onComplete: () => c.remove(),
      },
    )
  }
}

/**
 * Quién hace qué: en computadora la escena se fija y el pedido avanza de estado en estado con el
 * scroll. Cada estado se enciende al llegar, el rótulo del pedido cambia, Sofi salta al último estado
 * suyo con su cara, y lo de tu equipo late cuando le toca.
 */
function process() {
  const p = document.querySelector<HTMLElement>("[data-proceso]")
  const pin = p?.querySelector<HTMLElement>("[data-proceso-pin]")
  if (!p || !pin || !window.matchMedia("(min-width: 1024px)").matches) return
  p.classList.add("proceso--vivo")
  const states = [...p.querySelectorAll<HTMLElement>(".proceso__estado")]
  const sofiCells = [...p.querySelectorAll<HTMLElement>(".proceso__fila--sofi .proceso__celda")]
  const sofi = p.querySelector<HTMLElement>("[data-proceso-sofi]")
  const rotulo = p.querySelector<HTMLElement>("[data-proceso-estado]")
  const avance = p.querySelector<HTMLElement>("[data-proceso-avance]")
  const caras = sofi ? [...sofi.querySelectorAll<HTMLElement>("[data-cara]")] : []
  const salto = p.querySelector<HTMLElement>("[data-proceso-salto]")
  const dice = p.querySelector<HTMLElement>("[data-proceso-dice]")
  // Mientras espera, Sofi flota y se balancea: nunca queda quieta.
  const flota = p.querySelector<HTMLElement>("[data-proceso-flota]")
  if (flota) {
    gsap.to(flota, { y: -8, duration: 1.4, ease: "sine.inOut", yoyo: true, repeat: -1 })
    gsap.fromTo(
      flota,
      { rotate: -5 },
      { rotate: 5, duration: 2.1, ease: "sine.inOut", yoyo: true, repeat: -1 },
    )
  }
  const total = states.length
  let actual = -1
  const ir = (n: number) => {
    if (n === actual) return
    actual = n
    for (const el of p.querySelectorAll<HTMLElement>("[data-col]")) {
      const c = Number(el.dataset.col)
      el.classList.toggle("es-llego", c <= n)
      el.classList.toggle("es-ahora", c === n)
    }
    const state = states[n]
    if (rotulo && state) {
      rotulo.textContent = state.dataset.nombre ?? ""
      gsap.fromTo(rotulo, { scale: 0.8 }, { scale: 1, duration: 0.4, ease: "back.out(3)" })
    }
    // Sofi va a cada estado con su cara (en todos confirma y le avisa a la clienta); si además hay
    // algo de tu equipo, se inclina hacia él para avisarte.
    let k = n
    while (k > 0 && !states[k]?.dataset.cara) k--
    const cell = sofiCells[k]
    const cara = states[k]?.dataset.cara
    const tuyo = states[n]?.dataset.tuyo !== undefined
    if (sofi && cell && salto) {
      const x = cell.offsetLeft + cell.offsetWidth / 2 - sofi.offsetWidth / 2 - sofi.offsetLeft
      const cambia = Math.abs(Number(gsap.getProperty(sofi, "x")) - x) > 2
      if (cambia) {
        // Un salto de verdad: se agacha, se estira en el aire y rebota al caer.
        gsap.to(sofi, { x, duration: 0.55, ease: "power2.inOut", delay: 0.12 })
        gsap
          .timeline()
          .to(salto, { scaleX: 1.2, scaleY: 0.78, y: 6, duration: 0.12, ease: "power2.out" })
          .to(salto, { y: -54, scaleX: 0.88, scaleY: 1.16, duration: 0.3, ease: "power2.out" })
          .to(salto, { y: 0, scaleX: 1, scaleY: 1, duration: 0.25, ease: "power2.in" })
          .to(salto, { scaleX: 1.18, scaleY: 0.84, duration: 0.08 })
          .to(salto, { scaleX: 1, scaleY: 1, duration: 0.6, ease: "elastic.out(1.2, 0.35)" })
      } else {
        gsap.fromTo(
          salto,
          { y: 0 },
          { y: -16, duration: 0.18, yoyo: true, repeat: 1, ease: "sine.out" },
        )
      }
      gsap.to(salto, {
        rotate: tuyo && cara !== "feliz" ? 14 : 0,
        duration: 0.5,
        ease: "back.out(2)",
      })
      if (cara === "feliz") {
        gsap.fromTo(
          salto,
          { rotate: 0 },
          { rotate: 360, duration: 0.8, ease: "back.out(1.4)", delay: 0.4 },
        )
        chispas(sofi)
      }
    }
    for (const img of caras) img.classList.toggle("es-cara", img.dataset.cara === cara)
    if (dice && state) {
      dice.textContent = state.dataset.dice ?? ""
      dice.classList.toggle("es-tuyo", tuyo)
      dice.classList.toggle("es-izq", k >= total - 2)
      gsap.fromTo(
        dice,
        { scale: 0.4, opacity: 0, y: 10 },
        { scale: 1, opacity: 1, y: 0, duration: 0.45, ease: "back.out(2.6)", delay: 0.35 },
      )
    }
  }
  ir(0)
  ScrollTrigger.create({
    trigger: pin,
    start: "top top",
    end: () => `+=${total * 0.5 * window.innerHeight}`,
    pin: true,
    scrub: true,
    invalidateOnRefresh: true,
    onUpdate: (st) => {
      ir(Math.min(total - 1, Math.floor(st.progress * total)))
      if (avance) gsap.set(avance, { scaleX: st.progress })
    },
  })
}

/**
 * Cómo funciona: la venta por capítulos en el teléfono, con Sofi, como en el Inicio; el teléfono del
 * héroe baja hasta ella.
 */
export function startHowItWorks() {
  const quieta = reduceMotion()
  const sofi = loadSofi(quieta)
  if (quieta) return
  prepareScroll()
  sale(sofi)
  phoneTrip()
  process()
  closing()
}
