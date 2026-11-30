// El vidrio de Sofi: los shaders del globo y de su halo, y sus colores como parámetros. Los usan la
// Sofi de la web (`sofi.ts`) y la de la moto del seguimiento (`courier-scooter.ts`): una sola forma
// y una sola luz. Con la paleta naranja (`lib/sofi-palette.ts`) se ve como la marca. Solo lo traen
// piezas que cargan three.js aparte.
import { Color, Vector2, Vector3 } from "three"
import { ORANGE, type SofiPalette } from "../lib/sofi-palette"

export const sofiVertex = /* glsl */ `
uniform float uTiempo;
uniform float uOnda;
uniform vec2 uAplasta;   // x: ancho, y: alto (el resorte)
uniform vec3 uEstira;    // dirección y cuánto se estira al volar (z)
uniform float uColita;   // cuánto mueve la colita (cuando habla)
varying vec3 vObj;
varying vec3 vNormal;
varying vec3 vVista;

const vec3 COLA = vec3(-0.62, -0.78, 0.0);

vec3 forma(vec3 p) {
  vec3 q = p;
  // El cuerpo del globo: más ancho que alto y aplanado de frente, como una almohada.
  q *= vec3(1.16, 0.93, 0.74);
  // La colita: crece donde la normal apunta abajo a la izquierda.
  float meneo = sin(uTiempo * 11.0) * 0.32 * uColita;
  vec3 c = normalize(COLA + vec3(meneo, -meneo * 0.4, meneo * 0.6));
  float d = dot(p, c);
  float k = smoothstep(0.76, 1.0, d);
  q += c * k * k * k * 0.62;
  // Se afina hacia la punta: lo que no es la dirección de la cola se encoge.
  q -= (p - c * d) * k * k * 0.55;
  // Una onda suave y lenta: respira.
  float n = sin(p.x * 3.1 + uTiempo * 1.3) * sin(p.y * 2.7 + uTiempo * 1.05) * sin(p.z * 2.2 + uTiempo * 0.8);
  q += p * n * 0.04 * uOnda;
  q.y += sin(uTiempo * 1.6) * 0.012 * uOnda;
  // El resorte y el estirón del vuelo.
  q.x *= uAplasta.x;
  q.y *= uAplasta.y;
  q.z *= (uAplasta.x + uAplasta.y) * 0.5;
  vec2 e = uEstira.xy;
  float s = uEstira.z;
  float largo = dot(q.xy, e);
  q.xy += e * largo * s;
  q.xy -= (q.xy - e * largo) * s * 0.35;
  return q;
}

void main() {
  vec3 p = normalize(position);
  vObj = p;
  vec3 P = forma(p);
  // La normal sale de dos vecinos sobre la esfera.
  vec3 a = normalize(cross(p, abs(p.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 b = cross(p, a);
  float eps = 0.012;
  vec3 Pa = forma(normalize(p + a * eps));
  vec3 Pb = forma(normalize(p + b * eps));
  vec3 n = normalize(cross(Pa - P, Pb - P));
  if (dot(n, P) < 0.0) n = -n;
  vNormal = normalize(normalMatrix * n);
  vec4 mv = modelViewMatrix * vec4(P, 1.0);
  vVista = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`

/** La luz de estudio, que también ilumina la pintura de la moto. Pide `uFloor` y `uBounce`. */
export const STUDIO = /* glsl */ `
uniform vec3 uFloor;
uniform vec3 uBounce;

// El estudio de luz que el vidrio refleja y refracta: un cielo cálido, dos ventanas y el piso.
vec3 estudio(vec3 d) {
  float y = d.y;
  vec3 c = mix(uFloor, vec3(1.0, 0.94, 0.88), smoothstep(-0.45, 0.9, y));
  // Ventana grande arriba a la izquierda.
  float v1 = smoothstep(0.08, 0.0, abs(d.x + 0.42) - 0.26) * smoothstep(0.06, 0.0, abs(d.y - 0.62) - 0.2);
  // Ventana alta y angosta a la derecha.
  float v2 = smoothstep(0.05, 0.0, abs(d.x - 0.72) - 0.06) * smoothstep(0.08, 0.0, abs(d.y - 0.25) - 0.4);
  // El rebote de color del piso.
  float piso = smoothstep(-0.2, -0.85, y);
  c += vec3(1.0) * v1 * 2.4 + vec3(1.0, 0.96, 0.9) * v2 * 1.6;
  c += uBounce * piso * 0.9;
  return c;
}
`

export const sofiFragment = /* glsl */ `
precision highp float;
uniform float uTiempo;
uniform vec2 uMira;      // hacia dónde miran los ojos (-1..1)
uniform float uParpadeo; // 1 abierto, 0 cerrado
uniform float uFeliz;    // ojos en arco
uniform float uDecidida; // ojos con el párpado de arriba plano
uniform float uBrillo;   // un destello al celebrar
uniform vec3 uCuerpo;
uniform vec3 uHondo;
uniform vec3 uClaro;
uniform vec3 uRim;       // la luz del borde
uniform vec3 uCaustic;   // el brillo interno
uniform vec3 uTint;      // tiñe la película fina de una tienda que no es naranja
uniform float uTintAmount;
varying vec3 vObj;
varying vec3 vNormal;
varying vec3 vVista;

${STUDIO}

// Paleta de película fina: en naranja, solo tonos cálidos (oro, rosa y durazno).
vec3 pelicula(float t) {
  return vec3(0.78, 0.55, 0.45) + vec3(0.25, 0.32, 0.3) * cos(6.28318 * (vec3(1.0, 1.0, 1.0) * t + vec3(0.0, 0.18, 0.36)));
}

float pildora(vec2 p, vec2 c, vec2 r) {
  vec2 q = (p - c) / r;
  return (length(q) - 1.0) * min(r.x, r.y);
}

float arco(vec2 p, vec2 c, float r, float g) {
  vec2 q = p - c;
  float d = abs(length(q) - r) - g;
  // Solo la mitad de arriba: ojos felices ^ ^.
  return q.y < 0.0 ? length(vec2(abs(q.x) - r, q.y)) - g : d;
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(vVista);
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - nv, 2.6);

  vec3 R = reflect(-V, N);
  vec3 T = refract(-V, N, 1.0 / 1.45);
  vec3 refl = estudio(R);
  vec3 refr = estudio(T * vec3(1.0, 1.0, 1.0) + N * 0.25);

  // El cuerpo: luminoso al centro (la luz lo atraviesa) y más hondo solo en el borde.
  float grosor = mix(0.2, 1.0, pow(1.0 - nv, 1.4));
  vec3 cuerpo = mix(uClaro, uCuerpo, smoothstep(0.05, 0.75, grosor));
  cuerpo = mix(cuerpo, uHondo, smoothstep(0.78, 1.0, grosor) * 0.85);
  vec3 color = cuerpo * (0.72 + 0.5 * refr);
  // El brillo interno que junta la luz abajo, del lado contrario a la ventana.
  float caustica = pow(max(dot(N, normalize(vec3(0.35, -0.65, 0.65))), 0.0), 5.0);
  color += uCaustic * caustica * 0.75;
  // Una luz de borde, como el contraluz de un vidrio.
  float borde = smoothstep(0.55, 1.0, 1.0 - nv);
  // Película fina en el borde: oro, rosa y durazno.
  vec3 iris = pelicula(fres * 1.6 + N.y * 0.35 + N.x * 0.2 + uTiempo * 0.05);
  iris = mix(iris, vec3(dot(iris, vec3(0.3, 0.5, 0.2))) * uTint * 1.7, uTintAmount);
  color = mix(color, iris * 1.15, fres * 0.7);
  color += uRim * borde * 0.25;
  // Reflejos de las ventanas del estudio.
  color += refl * fres * 1.1;
  vec3 L = normalize(vec3(-0.45, 0.65, 0.6));
  float spec = pow(max(dot(R, L), 0.0), 110.0);
  float spec2 = pow(max(dot(R, normalize(vec3(0.6, 0.2, 0.75))), 0.0), 40.0);
  color += vec3(1.0) * spec * 1.8 + vec3(1.0, 0.9, 0.8) * spec2 * 0.35;
  color += vec3(1.0, 0.85, 0.7) * uBrillo * (0.25 + fres);

  // Los ojos, de frente.
  vec2 o = vObj.xy;
  float frente = smoothstep(0.25, 0.55, vObj.z);
  vec2 mira = uMira * vec2(0.09, 0.07);
  vec2 cI = vec2(-0.27, 0.1) + mira;
  vec2 cD = vec2(0.27, 0.1) + mira;
  float alto = mix(0.03, 0.155, uParpadeo);
  float dI = pildora(o, cI, vec2(0.083, alto));
  float dD = pildora(o, cD, vec2(0.083, alto));
  // Decidida: el párpado de arriba corta la píldora en recto.
  float tapa = (o.y - (cI.y + alto * 0.35));
  dI = mix(dI, max(dI, tapa), uDecidida);
  dD = mix(dD, max(dD, tapa), uDecidida);
  // Feliz: arcos.
  float aI = arco(o, cI - vec2(0.0, 0.03), 0.085, 0.028);
  float aD = arco(o, cD - vec2(0.0, 0.03), 0.085, 0.028);
  dI = mix(dI, aI, uFeliz);
  dD = mix(dD, aD, uFeliz);
  float d = min(dI, dD);
  float aa = fwidth(d) * 1.2;
  float ojo = (1.0 - smoothstep(-aa, aa, d)) * frente;
  vec3 tinta = vec3(0.13, 0.04, 0.01);
  // Un puntito de luz en cada ojo.
  float luzI = 1.0 - smoothstep(0.0, 0.022, length(o - cI - vec2(-0.025, alto * 0.45)));
  float luzD = 1.0 - smoothstep(0.0, 0.022, length(o - cD - vec2(-0.025, alto * 0.45)));
  float luz = max(luzI, luzD) * (1.0 - uFeliz) * step(0.06, alto);
  color = mix(color, tinta, ojo * 0.94);
  color += vec3(1.0) * luz * ojo * 0.9;

  // El centro deja ver un poco la página: es vidrio.
  float alfa = mix(0.74, 1.0, smoothstep(0.1, 0.7, grosor));
  alfa = max(alfa, ojo);
  gl_FragColor = vec4(color * alfa, alfa);
}
`

/** Una mancha de luz o de color que se apaga hacia el borde: el halo de Sofi. */
export const glowVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
export const glowFragment = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uFuerza;
uniform float uPre; // 1 para sumar luz (color ya multiplicado), 0 para pintar encima
varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  a = a * a * uFuerza;
  gl_FragColor = vec4(uColor * mix(1.0, a, uPre), a);
}
`

/** Lo que pide el globo, en reposo y con los colores de la paleta. */
export function sofiUniforms(quieta: boolean, palette: SofiPalette = ORANGE) {
  const uniforms = {
    uTiempo: { value: 0 },
    uOnda: { value: quieta ? 0 : 1 },
    uAplasta: { value: new Vector2(1, 1) },
    uEstira: { value: new Vector3(1, 0, 0) },
    uColita: { value: 0 },
    uMira: { value: new Vector2(0, 0) },
    uParpadeo: { value: 1 },
    uFeliz: { value: 0 },
    uDecidida: { value: 0 },
    uBrillo: { value: 0 },
    uCuerpo: { value: new Color() },
    uHondo: { value: new Color() },
    uClaro: { value: new Color() },
    uFloor: { value: new Vector3() },
    uBounce: { value: new Vector3() },
    uRim: { value: new Vector3() },
    uCaustic: { value: new Vector3() },
    uTint: { value: new Vector3() },
    uTintAmount: { value: 0 },
  }
  paintSofi(uniforms, palette)
  return uniforms
}

export function paintSofi(uniforms: ReturnType<typeof sofiUniforms>, palette: SofiPalette) {
  uniforms.uCuerpo.value.set(palette.body)
  uniforms.uHondo.value.set(palette.deep)
  uniforms.uClaro.value.set(palette.light)
  uniforms.uFloor.value.fromArray(palette.floor)
  uniforms.uBounce.value.fromArray(palette.bounce)
  uniforms.uRim.value.fromArray(palette.rim)
  uniforms.uCaustic.value.fromArray(palette.caustic)
  uniforms.uTint.value.fromArray(palette.tint)
  uniforms.uTintAmount.value = palette.tintAmount
}
