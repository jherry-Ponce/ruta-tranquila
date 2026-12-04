// Puntos de paso para el enlace a Google Maps, comprobados con el mapa de vías.
//
// Google Maps pega cada punto de paso a la vía más cercana. Si el punto queda junto a otra vía (una rampa,
// un cruce o un óvalo), Maps puede llevarte por esa vía. Pasó de verdad: en Pérez Araníbar un punto quedó a
// 22 m de la Bajada San Martín y Maps bajó a la Costa Verde en vez de seguir por Ejército. Por eso cada
// candidato se corre dentro de su ventana hasta un lugar donde no haya otra vía principal cerca, y si no hay
// ninguno, se descarta. La elección final (cuántos y cuáles) la hace `elegirPuntosDePaso` en
// public/enlaces.js, en el servidor para la tarjeta y en el celular para "Seguir con Google Maps".

import { candidatosDePasos } from '../public/enlaces.js';
import { segmentoDe } from './vias.js';
import { aMetros, aGrados, puntoEnSegmento } from './geo.js';

const CERCA_OTRA_VIA = 40; // m: otra avenida o una rampa sin nombre más cerca que esto
const CERCA_VIA_RAPIDA = 60; // m: una vía rápida, aunque sea por debajo o por encima
const PASO_BUSQUEDA = 15; // m entre los lugares que se prueban dentro de la ventana

// Para comparar nombres: sin tildes ni mayúsculas. ORS y el mapa de vías usan los nombres de OSM.
const normal = (nombre) =>
  (nombre ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

// r: ruta analizada (coordenadas [lon, lat], analisis.acumulado, pasos de ORS); pasos: los de armarPasos.
// Devuelve [{ m, peso, giro, lat, lon }].
export function puntosDePaso(r, pasos, red) {
  const { acumulado, distancia: total } = r.analisis;
  if (!red?.indice || !acumulado?.length) return [];
  const P = r.coordenadas.map(aMetros);

  const puntoEn = (m) => {
    let i = acumulado.findIndex((a) => a >= m);
    if (i <= 0) return P[Math.max(0, i)];
    const t = (m - acumulado[i - 1]) / (acumulado[i] - acumulado[i - 1] || 1);
    return [P[i - 1][0] + t * (P[i][0] - P[i - 1][0]), P[i - 1][1] + t * (P[i][1] - P[i - 1][1])];
  };
  // Nombres de la calle por la que va la ruta en el metro m (ORS a veces junta dos con coma).
  const callesEn = (m) => {
    let k = 0;
    while (k + 1 < pasos.length && pasos[k + 1].inicioMetros <= m) k++;
    const nombre = r.pasos[k]?.name;
    return new Set(nombre && nombre !== '-' ? nombre.split(/[,;]/).map(normal) : []);
  };
  const limpio = (m) => {
    const p = puntoEn(m);
    const propias = callesEn(m);
    let sucio = false;
    red.indice.buscar(p[0] - CERCA_VIA_RAPIDA, p[1] - CERCA_VIA_RAPIDA, p[0] + CERCA_VIA_RAPIDA, p[1] + CERCA_VIA_RAPIDA, (id) => {
      if (sucio) return;
      const { via, a, b } = segmentoDe(red, id);
      if (propias.has(normal(via.nombre))) return;
      const d = puntoEnSegmento(p, a, b).d;
      if (d < CERCA_OTRA_VIA || (via.clase === 'autopista' && d < CERCA_VIA_RAPIDA)) sucio = true;
    });
    return !sucio;
  };

  const elegidos = [];
  for (const c of candidatosDePasos(pasos, total)) {
    // Primero el lugar ideal; luego, alternando, cada vez más lejos dentro de la ventana.
    let m = null;
    for (let d = 0; m === null && (c.m + d <= c.max || c.m - d >= c.min); d += PASO_BUSQUEDA) {
      if (c.m + d <= c.max && c.m + d < total && limpio(c.m + d)) m = c.m + d;
      else if (d && c.m - d >= c.min && c.m - d > 0 && limpio(c.m - d)) m = c.m - d;
    }
    if (m === null) continue;
    const [lon, lat] = aGrados(puntoEn(m));
    elegidos.push({ m: Math.round(m), peso: c.peso, giro: c.giro, lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) });
  }
  return elegidos;
}
