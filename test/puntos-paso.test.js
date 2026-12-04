import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cargarRed } from '../server/vias.js';
import { puntosDePaso } from '../server/puntos-paso.js';
import { aMetros, distancia } from '../server/geo.js';

// Mapa de vías de prueba: una avenida recta de 2 km hacia el este y, a los 1000 m, una rampa que baja
// (como la Bajada San Martín junto a Pérez Araníbar, que llevó a Maps a la Costa Verde).
const LAT = -12.1;
const LON0 = -77.06;
const GRADO_LON = 111_320 * Math.cos((-12.05 * Math.PI) / 180);
const lonEn = (m) => LON0 + m / GRADO_LON;
const avenida = Array.from({ length: 41 }, (_, i) => [lonEn(i * 50), LAT]);
const rampa = [[lonEn(1000), LAT], [lonEn(1000), LAT - 0.003]];

function redDePrueba(vias) {
  const carpeta = mkdtempSync(join(tmpdir(), 'voy-tranqui-'));
  const archivo = join(carpeta, 'vias.json');
  writeFileSync(archivo, JSON.stringify({ vias }));
  return cargarRed(archivo);
}

// Ruta que va por toda la avenida, en el formato que usa planificar.
function rutaPorLaAvenida(nombre = 'Avenida Prueba') {
  const P = avenida.map(aMetros);
  const acumulado = [0];
  for (let i = 1; i < P.length; i++) acumulado.push(acumulado[i - 1] + distancia(P[i - 1], P[i]));
  const total = acumulado.at(-1);
  return {
    r: {
      coordenadas: avenida,
      analisis: { acumulado, distancia: total },
      pasos: [{ name: nombre, type: 11, way_points: [0, 40], distance: total }, { name: '-', type: 10, way_points: [40, 40], distance: 0 }],
    },
    pasos: [{ inicioMetros: 0, distanciaMetros: total, tipo: 11, porAvenida: true }, { inicioMetros: Math.round(total), distanciaMetros: 0, tipo: 10 }],
  };
}

test('un punto de paso nunca queda junto a una rampa: se corre por la avenida', () => {
  const red = redDePrueba([
    { n: 'Avenida Prueba', c: 'secundaria', g: avenida },
    { n: 'Bajada de Prueba', c: 'secundaria', g: rampa },
  ]);
  const { r, pasos } = rutaPorLaAvenida();
  const puntos = puntosDePaso(r, pasos, red);
  assert.ok(puntos.length > 0);
  // La propia avenida no cuenta como "otra vía": hay puntos sobre ella.
  assert.ok(puntos.some((p) => Math.abs(p.m - 500) < 20));
  // Ninguno a menos de 40 m de la rampa; el de los 1000 m se corrió.
  assert.ok(puntos.every((p) => Math.abs(p.m - 1000) >= 40), JSON.stringify(puntos.map((p) => p.m)));
  assert.ok(puntos.some((p) => Math.abs(p.m - 1000) <= 100));
  // Cada punto lleva sus coordenadas para el enlace.
  assert.ok(puntos.every((p) => Math.abs(p.lat - LAT) < 0.0001 && p.lon > LON0));
});

test('junto a una vía rápida tampoco, aunque esté a 50 m', () => {
  const paralela = avenida.slice(18, 23).map(([lon]) => [lon, LAT - 50 / 110_574]);
  const red = redDePrueba([
    { n: 'Avenida Prueba', c: 'secundaria', g: avenida },
    { n: 'Vía Expresa de Prueba', c: 'autopista', g: paralela },
  ]);
  const { r, pasos } = rutaPorLaAvenida();
  const puntos = puntosDePaso(r, pasos, red);
  assert.ok(puntos.every((p) => p.m < 860 || p.m > 1140), JSON.stringify(puntos.map((p) => p.m)));
});

test('los nombres se comparan sin tildes ni mayúsculas', () => {
  const red = redDePrueba([{ n: 'Avenida Pérez Araníbar', c: 'secundaria', g: avenida }]);
  const { r, pasos } = rutaPorLaAvenida('avenida perez aranibar');
  assert.ok(puntosDePaso(r, pasos, red).length >= 6);
});
