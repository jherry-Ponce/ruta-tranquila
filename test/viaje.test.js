import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proyectarEnRuta, enlaceSeguirEnGoogle, rumboEnRuta, datosParaAuto } from '../public/viaje.js';
import { metrosDePaso, maxPuntosDePaso } from '../public/enlaces.js';

// Ruta recta de 5 km hacia el este, con un punto cada 100 m (en metros).
const P = Array.from({ length: 51 }, (_, i) => [i * 100, 0]);
const acumulado = P.map(([x]) => x);

test('normalmente busca la posición solo cerca de donde ibas', () => {
  const lejos = proyectarEnRuta(P, acumulado, [3500, 5], 500);
  assert.ok(lejos.d > 40, 'a 3 km de distancia no debe engancharse');
});

test('al volver a encender la pantalla encuentra la posición aunque hayas avanzado mucho', () => {
  const r = proyectarEnRuta(P, acumulado, [3500, 5], 500, true);
  assert.ok(r.d < 6);
  assert.ok(Math.abs(r.s - 3500) < 1);
});

test('el enlace a Google Maps parte de tu ubicación y sigue lo que falta de la ruta', () => {
  const geometria = Array.from({ length: 51 }, (_, i) => [-12.1, -77.05 + i * 0.001]);
  const url = new URL(enlaceSeguirEnGoogle(geometria, acumulado, 1000, 'bicycling'));
  const q = url.searchParams;

  assert.equal(q.get('origin'), null);
  assert.equal(q.get('travelmode'), 'bicycling');
  assert.equal(q.get('dir_action'), 'navigate');
  assert.equal(q.get('destination'), '-12.10000,-77.00000');
  const puntos = q.get('waypoints').split('|');
  assert.equal(puntos.length, 3);
  // Los puntos de paso están después de lo ya recorrido (1 km = índice 10).
  assert.ok(puntos.every((p) => Number(p.split(',')[1]) > -77.04));
});

test('si falta poco, el enlace va directo al destino', () => {
  const geometria = Array.from({ length: 51 }, (_, i) => [-12.1, -77.05 + i * 0.001]);
  const q = new URL(enlaceSeguirEnGoogle(geometria, acumulado, 4000)).searchParams;
  assert.equal(q.get('waypoints'), null);
  assert.equal(q.get('travelmode'), 'driving');
});

// ----- Puntos de paso en los giros clave -----
const giro = (inicioMetros, distanciaMetros, tipo = 1, porAvenida = false) => ({ inicioMetros, distanciaMetros, tipo, porAvenida });

test('los puntos de paso van a media cuadra después de cada giro', () => {
  const pasos = [giro(0, 800, 11), giro(800, 1200), giro(2000, 2000, 0), giro(4000, 1000, 6), giro(5000, 0, 10)];
  // 860 y 2060 son los giros; 3500 (el relleno más cercano al medio) parte la recta de casi 3 km.
  assert.deepEqual(metrosDePaso(pasos, 5000, { maximo: 9 }), [860, 2060, 3500]);
});

test('con más giros que puntos quedan repartidos y se prefieren las bifurcaciones', () => {
  // Un giro cada 300 m en 6 km; en el km 3 hay una bifurcación ("mantente a la derecha").
  const pasos = Array.from({ length: 20 }, (_, i) => giro(i * 300, 300, i === 10 ? 13 : 1));
  const metros = metrosDePaso(pasos, 6000, { maximo: 3 });
  assert.equal(metros.length, 3);
  assert.ok(metros.includes(3060), 'la bifurcación debe quedar');
  assert.ok(metros[0] < 2000 && metros[2] > 4000, `repartidos a lo largo: ${metros}`);
});

test('una calle recta muy larga recibe puntos al medio para que Maps no se vaya por otro lado', () => {
  const metros = metrosDePaso([giro(0, 6000, 11)], 6000, { maximo: 9 });
  assert.ok(metros.length >= 3);
  assert.ok(metros.every((m, i) => i === 0 || m - metros[i - 1] <= 1500), `${metros}`);
});

test('no pone puntos en lo ya recorrido ni pegados a la llegada', () => {
  const pasos = [giro(500, 500), giro(1000, 1000), giro(4900, 100)];
  const metros = metrosDePaso(pasos, 5000, { desde: 800, maximo: 9 });
  assert.equal(metros[0], 1060); // el giro de los 500 m ya pasó
  assert.ok(metros.every((m) => m >= 900 && m <= 4850), `${metros}`);
});

test('en Android usa 9 puntos (abre la app de Maps) y en otros 3', () => {
  assert.equal(maxPuntosDePaso('Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/131 Mobile'), 9);
  assert.equal(maxPuntosDePaso('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 3);
  assert.equal(maxPuntosDePaso('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 3);
});

test('el enlace del viaje usa los giros de lo que falta, hasta 9', () => {
  const geometria = Array.from({ length: 51 }, (_, i) => [-12.1, -77.05 + i * 0.001]);
  const pasos = Array.from({ length: 12 }, (_, i) => giro(i * 400, 400));
  const q = new URL(enlaceSeguirEnGoogle(geometria, acumulado, 1000, 'driving', pasos, 9)).searchParams;
  const puntos = q.get('waypoints').split('|');
  assert.equal(puntos.length, 9); // giros entre 1,1 km y 4,85 km: 1260, 1660, ..., 4460
  assert.ok(puntos.every((p) => Number(p.split(',')[1]) > -77.04));
});

// ----- Flecha de tu posición -----
test('la flecha apunta hacia donde avanza la ruta', () => {
  assert.equal(Math.round(rumboEnRuta(P, acumulado, 1000)), 90); // ruta hacia el este
  const enL = [[0, 0], [0, 100], [100, 100]]; // primero al norte, luego al este
  const acL = [0, 100, 200];
  assert.equal(Math.round(rumboEnRuta(enL, acL, 20)), 0);
  assert.equal(Math.round(rumboEnRuta(enL, acL, 150)), 90);
  assert.equal(Math.round(rumboEnRuta(enL, acL, 200)), 90); // al final mira el último tramo
});

test('datosParaAuto: lo que ve la pantalla del carro', () => {
  const base = { lat: -12.1, lon: -77.03, rumbo: 89.6, total: 2000, duracion: 600 };
  const conGiro = datosParaAuto({ ...base, recorrido: 500, siguiente: { maniobra: 'Gira a la derecha en Av. Ejército', tipo: 1 }, faltan: 123.4 });
  assert.deepEqual(conGiro, {
    instruccion: 'Gira a la derecha en Av. Ejército',
    tipo: 1,
    distancia: 123,
    restanteMetros: 1500,
    restanteSegundos: 450, // proporcional a lo que falta
    lat: -12.1,
    lon: -77.03,
    rumbo: 90,
    recorrido: 500,
  });
  // Fuera de la ruta: sin maniobra, solo el aviso.
  const fuera = datosParaAuto({ ...base, recorrido: 500, aviso: 'Te saliste de la ruta' });
  assert.equal(fuera.instruccion, 'Te saliste de la ruta');
  assert.equal(fuera.tipo, null);
  assert.equal(fuera.distancia, null);
  // Un paso sin tipo (datos viejos) no inventa una maniobra.
  assert.equal(datosParaAuto({ ...base, siguiente: { maniobra: 'Sigue' }, faltan: 50 }).tipo, null);
  // Nunca distancias negativas.
  assert.equal(datosParaAuto({ ...base, recorrido: 2100 }).restanteMetros, 0);
});
