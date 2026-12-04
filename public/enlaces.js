// Enlaces a otras apps: Street View para mirar un cruce antes de salir y WhatsApp para avisar a la familia.
// Solo se abren si la persona los toca.

const M_LAT = 110_574;
const M_LON = 111_320 * Math.cos((-12.05 * Math.PI) / 180);

// Dirección de avance de la ruta (0 = norte, 90 = este) cerca de un punto, para mirar en Street View
// hacia donde vas a llegar.
export function rumboEn(geometria, lat, lon) {
  let mejor = 0;
  let menor = Infinity;
  geometria.forEach(([la, lo], i) => {
    const d = ((la - lat) * M_LAT) ** 2 + ((lo - lon) * M_LON) ** 2;
    if (d < menor) {
      menor = d;
      mejor = i;
    }
  });
  const a = geometria[Math.max(0, Math.min(mejor, geometria.length - 2))];
  const b = geometria[Math.min(geometria.length - 1, Math.max(mejor, 0) + 1)];
  if (!a || !b || a === b) return 0;
  const grados = (Math.atan2((b[1] - a[1]) * M_LON, (b[0] - a[0]) * M_LAT) * 180) / Math.PI;
  return Math.round((grados + 360) % 360);
}

// ----- Puntos de paso para Google Maps -----
// Google Maps no recibe la ruta completa: solo destino y puntos de paso, y entre uno y otro elige su propio
// camino (a veces por la Costa Verde o una avenida). Por eso los puntos van donde la ruta tranquila gira,
// a media cuadra después del giro, que es donde Maps tomaría otro camino, y en los tramos largos sin giros.
// Un punto nunca va dentro de un óvalo ni junto a otra vía (una rampa, un cruce): Maps lo pegaría a esa vía
// y te llevaría por ella. Eso lo comprueba el servidor con el mapa de vías (server/puntos-paso.js).
// Máximo: 3 en el navegador del celular y 9 en la app de Google Maps (documentación de Maps URLs).
export const MAX_PUNTOS_NAVEGADOR = 3;
export const MAX_PUNTOS_APP = 9;
// En Android el enlace abre la app de Google Maps (también desde la app Voy Tranqui).
export const maxPuntosDePaso = (agente = globalThis.navigator?.userAgent ?? '') =>
  /Android/i.test(agente) ? MAX_PUNTOS_APP : MAX_PUNTOS_NAVEGADOR;

// Maniobras de OpenRouteService que deciden el camino: giros, bifurcaciones, óvalos y vuelta en U.
const GIROS = new Set([0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 13]);
// Bifurcaciones y óvalos: tomar el lado equivocado suele llevar a una vía rápida.
const BIFURCACIONES = new Set([4, 5, 7, 8, 12, 13]);
const OVALOS = new Set([7, 8]);
const TRAS_EL_GIRO = 60; // m: media cuadra, para no dejar el punto justo en el cruce
const VENTANA_GIRO = 250; // m: hasta dónde se puede correr el punto si el lugar ideal no sirve
const CADA_RELLENO = 250; // m: lugares posibles para partir los tramos largos sin giros
const MARGEN_SALIDA = 100;
const MARGEN_LLEGADA = 150;
const JUNTOS = 40; // m: dos giros más cerca que esto cuentan como uno
const HUECO_PARA_RELLENAR = 1500; // m: un tramo más largo que esto sin puntos recibe uno cerca del medio
const LEJOS_DEL_BORDE = 300; // m: el punto de relleno no va pegado a otro punto

// Lugares posibles para los puntos de paso, a partir de las maniobras: [{ m, min, max, peso, giro }].
// `m` es el lugar ideal y [min, max] la ventana donde se puede correr. Los rellenos (giro: false) solo se
// usan para partir tramos largos.
export function candidatosDePasos(pasos, total) {
  const lista = [];
  (pasos ?? []).forEach((p, k) => {
    if (!GIROS.has(p.tipo)) return;
    // En un óvalo, el punto va después de salir de él, en la calle siguiente.
    const sigue = OVALOS.has(p.tipo) ? pasos[k + 1] : p;
    if (!sigue) return;
    const inicio = OVALOS.has(p.tipo) ? p.inicioMetros + (p.distanciaMetros ?? 0) : sigue.inicioMetros;
    const largo = sigue.distanciaMetros ?? 0;
    const m = inicio + Math.min(TRAS_EL_GIRO, largo / 2);
    // Pesa más una bifurcación o salir de una avenida a una calle: es donde Maps seguiría de largo.
    const saleDeAvenida = pasos[k - 1]?.porAvenida && !p.porAvenida;
    const peso = BIFURCACIONES.has(p.tipo) || saleDeAvenida ? 2 : 1;
    lista.push({ m, min: inicio + Math.min(20, largo / 3), max: inicio + Math.max(Math.min(VENTANA_GIRO, largo - 30), largo / 2), peso, giro: true });
  });
  for (let m = CADA_RELLENO; m < total; m += CADA_RELLENO) lista.push({ m, min: m - 100, max: m + 100, peso: 1, giro: false });
  return lista;
}

// Elige los puntos de paso entre los candidatos y devuelve sus metros sobre la ruta, de menor a mayor.
// desde: lo ya recorrido.
export function elegirPuntosDePaso(candidatos, total, { desde = 0, maximo = MAX_PUNTOS_NAVEGADOR } = {}) {
  const enRango = (candidatos ?? []).filter((c) => c.m >= desde + MARGEN_SALIDA && c.m <= total - MARGEN_LLEGADA).sort((a, b) => a.m - b.m);
  const puntos = [];
  for (const c of enRango.filter((c) => c.giro)) {
    const previo = puntos.at(-1);
    if (previo && c.m - previo.m < JUNTOS) previo.peso = Math.max(previo.peso, c.peso);
    else puntos.push({ m: c.m, peso: c.peso });
  }
  // Si sobran, se quita el que deja menos hueco (por su peso), para que queden repartidos.
  while (puntos.length > maximo) {
    let quitar = 0;
    let menor = Infinity;
    puntos.forEach((p, i) => {
      const valor = ((puntos[i + 1]?.m ?? total) - (puntos[i - 1]?.m ?? desde)) * p.peso;
      if (valor < menor) {
        menor = valor;
        quitar = i;
      }
    });
    puntos.splice(quitar, 1);
  }
  // Si faltan, se parte el tramo más largo sin puntos con el relleno más cercano a su medio.
  const rellenos = enRango.filter((c) => !c.giro);
  const sinArreglo = new Set();
  while (puntos.length < maximo) {
    const bordes = [desde, ...puntos.map((p) => p.m), total];
    let i = -1;
    for (let k = 0; k < bordes.length - 1; k++) {
      if (sinArreglo.has(bordes[k]) || bordes[k + 1] - bordes[k] <= HUECO_PARA_RELLENAR) continue;
      if (i < 0 || bordes[k + 1] - bordes[k] > bordes[i + 1] - bordes[i]) i = k;
    }
    if (i < 0) break;
    const [a, b] = [bordes[i], bordes[i + 1]];
    const medio = (a + b) / 2;
    const r = rellenos.filter((c) => c.m > a + LEJOS_DEL_BORDE && c.m < b - LEJOS_DEL_BORDE).sort((x, y) => Math.abs(x.m - medio) - Math.abs(y.m - medio))[0];
    if (!r) sinArreglo.add(a);
    else puntos.splice(i, 0, { m: r.m, peso: 1 });
  }
  return puntos.map((p) => p.m);
}

// Atajo sin el mapa de vías (pruebas y respaldo): candidatos de las maniobras en su lugar ideal.
export const metrosDePaso = (pasos, total, opciones) => elegirPuntosDePaso(candidatosDePasos(pasos, total), total, opciones);

// Punto de la geometría que está a `m` metros del inicio, según el acumulado de distancias.
export const puntoEnMetros = (geometria, acumulado, m) => geometria[Math.max(0, acumulado.findIndex((a) => a >= m))];

export function enlaceStreetView(lat, lon, rumbo = 0) {
  const q = new URLSearchParams({ api: '1', map_action: 'pano', viewpoint: `${lat.toFixed(6)},${lon.toFixed(6)}`, heading: String(rumbo), pitch: '0', fov: '90' });
  return `https://www.google.com/maps/@?${q}`;
}

const hora = (fecha) => fecha.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' });

export function mensajeEnCamino(destino, segundosRestantes, ahora = new Date()) {
  const llegada = new Date(ahora.getTime() + Math.max(0, segundosRestantes) * 1000);
  // Sin punto final: la hora ya puede terminar en "p. m.".
  return `Voy en camino${destino ? ` a ${destino}` : ''} con Voy Tranqui 🙂. Llego aprox. a las ${hora(llegada)}`;
}

export const mensajeLlegue = (destino) => `Ya llegué bien${destino ? ` a ${destino}` : ''} 🙂 (Voy Tranqui)`;

export const enlaceWhatsApp = (texto) => `https://wa.me/?text=${encodeURIComponent(texto)}`;
