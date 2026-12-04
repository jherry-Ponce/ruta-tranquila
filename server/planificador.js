// Genera rutas candidatas, las puntúa y elige la más tranquila, la más rápida y una alternativa.
//
// OpenRouteService no permite pedir "evita avenidas", así que se piden varias rutas con driving-car:
// - la más rápida y sus alternativas;
// - sin recorrer avenidas grandes (zonas a evitar sobre primarias, troncales y autopistas), "fastest" y "shortest";
// - sin recorrer avenidas grandes ni medianas, "shortest".
// Se probó también el perfil cycling-regular, pero en Lima sigue las ciclovías de las avenidas y, recalculado
// para auto, terminaba en vías rápidas; por eso no se usa.

import { pedirRutas, ErrorServicio } from './ors.js';
import { zonasAEvitar } from './zonas.js';
import { medirTrafico, hayKeyTomTom, incidentesDeLaZona, zonasDeIncidentes } from './trafico.js';
import { analizarRuta, tramosPorClase, PRINCIPALES } from './analisis.js';
import { calcularPuntaje } from './puntaje.js';
import { armarPasos, abreviar, formatoDistancia, avisoCruce } from './pasos.js';
import { elegirPuntosDePaso } from '../public/enlaces.js';
import { puntosDePaso } from './puntos-paso.js';
import { evaluarHorario } from './horario.js';
import { aMetros, distancia, fraccionCompartida } from './geo.js';
import { analizarGiros } from './giros.js';
import { snapACiclovia } from './snap-ciclovia.js';

const ALTERNATIVAS = { target_count: 3, weight_factor: 1.6, share_factor: 0.6 };
// elevation: subida y bajada de cada ruta, para estimar la batería de scooters y motos eléctricas.
const BASE = { extra_info: ['waytype'], instructions: true, language: 'es', units: 'm', elevation: true };
const ERRORES_DEFINITIVOS = new Set(['sin_key', 'key_invalida', 'limite', 'red', 2009, 2010]);
// En una búsqueda, solo estos errores la cortan: si una variante tarda o falla la red, se sigue con las demás.
const ERRORES_DE_CUENTA = new Set(['sin_key', 'key_invalida', 'limite']);
// Plazo de todos los pedidos a ORS de una búsqueda: deja margen para el tráfico de TomTom (8 s) dentro de
// los 60 s de Vercel. Las alternativas son un extra: si no llegan en su plazo, se sigue sin ellas.
const PLAZO_BUSQUEDA = 32_000;
const PLAZO_ALTERNATIVAS = 12_000;
// Con muchas zonas a evitar, las alternativas de ORS se vuelven lentas en viajes largos: La Paz 2551 →
// Parque Kennedy (9 km en línea recta) tardaba 34 s o más. En viajes cortos llegan rápido y aportan
// caminos que la preferencia sola no elige (Magdalena → Larcomar por el malecón).
const DISTANCIA_ALTERNATIVAS = 7_000; // m en línea recta

const NOMBRE_CLASE = { autopista: 'vía rápida', primaria: 'avenida grande', secundaria: 'avenida mediana' };
const CONSEJO_TRAMO = {
  autopista: 'Vía rápida: los vehículos van muy rápido. Si recién empiezas, evítala o ve acompañado.',
  primaria: 'Avenida grande: ve por el carril derecho, a velocidad constante y con distancia.',
  secundaria: 'Avenida mediana: atento a combis y buses que se detienen y a autos que giran.',
};

// Pasa una ruta GeoJSON de ORS a un formato interno.
function leerRuta(feature, origen) {
  const props = feature.properties;
  const pasos = (props.segments ?? []).flatMap((segmento) => segmento.steps ?? []);
  const coordenadas = feature.geometry.coordinates.map(([lon, lat]) => [lon, lat]);
  return {
    origen,
    coordenadas,
    metros: coordenadas.map(aMetros),
    distancia: props.summary?.distance ?? 0,
    duracion: props.summary?.duration ?? 0,
    pasos,
    waytype: props.extras?.waytype?.values ?? [],
    subida: props.ascent ?? 0,
    bajada: props.descent ?? 0,
  };
}

async function conAlternativas(perfil, cuerpo, origen, plazo = Date.now() + PLAZO_BUSQUEDA) {
  try {
    const fc = await pedirRutas(perfil, { ...cuerpo, alternative_routes: ALTERNATIVAS }, plazo - Date.now());
    return fc.features.map((f, i) => leerRuta(f, i === 0 ? origen : `${origen}-alt${i}`));
  } catch (error) {
    // Las rutas alternativas tienen límites propios (por ejemplo de distancia); se reintenta sin ellas.
    if (ERRORES_DE_CUENTA.has(error.codigo)) throw error;
    const fc = await pedirRutas(perfil, cuerpo, plazo - Date.now());
    return fc.features.map((f) => leerRuta(f, origen));
  }
}

// Una ruta que evita recorrer ciertas clases de vía. Si ORS la rechaza (por ejemplo porque las zonas
// dejan aislado un punto), se descarta sin cortar la búsqueda.
// Con `alternativas` se piden en paralelo la ruta sola y otra con hasta 3 caminos, y se devuelve una lista.
// Con muchas zonas a evitar, ORS puede tardar 30 s o más en las alternativas (La Paz → Parque Kennedy),
// así que solo se esperan PLAZO_ALTERNATIVAS; la ruta sola llega antes y nunca se pierde por ellas.
async function sinAvenidas(cuerpo, red, extremos, clases, preference, origen, perfil = 'driving-car', zonasExtra = [], alternativas = false, plazo = Date.now() + PLAZO_BUSQUEDA) {
  const zonas = [...(clases.size ? zonasAEvitar(red, extremos, clases) : []), ...zonasExtra];
  const opciones = zonas.length ? { avoid_polygons: { type: 'MultiPolygon', coordinates: zonas } } : {};
  if (perfil !== 'driving-car') opciones.avoid_features = ['steps'];
  const pedido = { ...cuerpo, preference, options: opciones };
  const extras = alternativas
    ? pedirRutas(perfil, { ...pedido, alternative_routes: ALTERNATIVAS }, Math.min(PLAZO_ALTERNATIVAS, plazo - Date.now()))
        .then((fc) => fc.features.slice(1).map((f, i) => ({ ruta: leerRuta(f, `${origen}-alt${i + 1}`) })))
        .catch(() => [])
    : Promise.resolve([]);
  let principal;
  try {
    const fc = await pedirRutas(perfil, pedido, plazo - Date.now());
    principal = { ruta: leerRuta(fc.features[0], origen) };
  } catch (error) {
    if (ERRORES_DE_CUENTA.has(error.codigo)) throw error;
    principal = { descartada: `${origen}: ORS no pudo calcularla (${error.message})` };
  }
  if (!alternativas) return principal;
  return [principal, ...(await extras)];
}

const sonIguales = (a, b) => fraccionCompartida(a.metros, b.metros) > 0.9 && fraccionCompartida(b.metros, a.metros) > 0.9;

function kmEnRuta(ruta, lon, lat) {
  const p = aMetros([lon, lat]);
  let mejor = 0;
  let menor = Infinity;
  ruta.metros.forEach((q, i) => {
    const d = distancia(p, q);
    if (d < menor) {
      menor = d;
      mejor = i;
    }
  });
  return ruta.analisis.acumulado[mejor] / 1000;
}

function puntosCriticos(ruta, vehiculo, snapInicio) {
  const { tramos, cruces, distancia: total } = ruta.analisis;
  // En bici o monopatín, una avenida al salir o al llegar se recorre a pie, empujando, hasta la
  // ciclovía o calle tranquila más cercana: es más seguro que meterse a la avenida.
  const aPie = (t) => vehiculo === 'bici' && t.longitud <= 400 && (t.desde < 300 || total - t.hasta < 300);
  const lista = [
    ...tramos.filter(aPie).map((t) => ({
      tipo: 'tramo',
      clase: t.clase,
      titulo: `Camina ${formatoDistancia(t.longitud)} empujando la bici por ${t.nombres.map(abreviar).join(' y ') || 'la avenida'}`,
      detalle: 'Bájate y ve por la vereda hasta la ciclovía o la calle tranquila más cercana; no vayas por la pista de la avenida.',
      lon: t.punto[0],
      lat: t.punto[1],
      km: t.desde / 1000,
    })),
    ...tramos.filter((t) => !aPie(t)).map((t) => ({
      tipo: 'tramo',
      clase: t.clase,
      titulo: `Tramo de ${formatoDistancia(t.longitud)} por ${t.nombres.length ? t.nombres.map(abreviar).join(' y ') : `una ${NOMBRE_CLASE[t.clase]}`}`,
      detalle: CONSEJO_TRAMO[t.clase],
      lon: t.punto[0],
      lat: t.punto[1],
      km: t.desde / 1000,
    })),
    ...cruces.map((c) => ({
      tipo: 'cruce',
      clase: c.clase,
      titulo: `Cruce con ${c.nombres.length ? c.nombres.map(abreviar).join(' y ') : `una ${NOMBRE_CLASE[c.clase]}`}`,
      detalle: avisoCruce(c),
      lon: c.punto[0],
      lat: c.punto[1],
      km: c.en / 1000,
    })),
  ];
  if (ruta.trafico?.confiable) {
    for (const t of ruta.trafico.tramos) {
      const minutos = Math.round(t.retrasoSegundos / 60);
      lista.push({
        tipo: 'trafico',
        clase: 'trafico',
        titulo: `${t.categoria}${t.velocidadKmh ? ` (${Math.round(t.velocidadKmh)} km/h)` : ''}`,
        detalle: `Según TomTom, ahora mismo${minutos >= 1 ? ` hay unos ${minutos} min de demora aquí` : ' hay tráfico aquí'}. Ten paciencia y guarda distancia.`,
        lon: t.lon,
        lat: t.lat,
        km: kmEnRuta(ruta, t.lon, t.lat),
      });
    }
  }

  // Aviso de caminata al inicio cuando el snap mueve el origen a la ciclovía.
  if (snapInicio) {
    lista.unshift({
      tipo: 'caminata',
      clase: 'caminata',
      titulo: `Camina ${formatoDistancia(snapInicio.distanciaCaminata)} hasta la ciclovía${snapInicio.nombre ? ` (${abreviar(snapInicio.nombre)})` : ''}`,
      detalle: `Sales junto a una avenida: antes de montar, ve a pie por la vereda (unos ${snapInicio.minutosCaminata} min) hasta la entrada de la ciclovía. La ruta comienza ahí.`,
      lon: snapInicio.origenLon,
      lat: snapInicio.origenLat,
      km: 0,
    });
  }
  return lista.sort((a, b) => a.km - b.km).map((p) => ({ ...p, metros: Math.round(p.km * 1000), km: Math.round(p.km * 10) / 10 }));
}

// Enlace de la tarjeta. El servidor no sabe en qué equipo se abrirá, así que usa el máximo seguro (3, el del
// navegador del celular). El del modo viaje (public/viaje.js) usa 9 en Android. Puntos en los giros clave.
function enlaceGoogleMaps(ruta, candidatos) {
  const c = ruta.coordenadas;
  const fmt = ([lon, lat]) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const q = new URLSearchParams({ api: '1', origin: fmt(c[0]), destination: fmt(c.at(-1)), travelmode: 'driving' });
  const elegidos = elegirPuntosDePaso(candidatos, ruta.analisis.distancia).map((m) => candidatos.find((p) => p.m === m));
  if (elegidos.length) q.set('waypoints', elegidos.map((p) => fmt([p.lon, p.lat])).join('|'));
  return `https://www.google.com/maps/dir/?${q}`;
}

function resumen(ruta, nota) {
  return {
    origen: ruta.origen,
    km: Math.round(ruta.distancia / 100) / 10,
    minutos: Math.round((ruta.duracion + (ruta.caminataSegundos ?? 0)) / 60),
    puntaje: ruta.puntaje?.valor ?? null,
    cruces: ruta.analisis?.cruces.length ?? null,
    nota,
  };
}

// Cuadrado de ~80 m alrededor de cada punto a evitar. Se omiten los que están junto a la salida o la llegada,
// porque ORS no puede salir ni llegar dentro de una zona prohibida.
const MAX_PUNTOS_EVITAR = 20;
export function zonasDePuntos(puntos, extremos = []) {
  const validos = (Array.isArray(puntos) ? puntos : [])
    .map((p) => ({ lat: Number(p?.lat), lon: Number(p?.lon) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
    .filter((p) => extremos.every((e) => distancia(aMetros([p.lon, p.lat]), aMetros([e.lon, e.lat])) > 150))
    .slice(0, MAX_PUNTOS_EVITAR);
  return validos.map(({ lat, lon }) => {
    const dLat = 40 / 110_574;
    const dLon = 40 / (111_320 * Math.cos((lat * Math.PI) / 180));
    return [[[lon - dLon, lat - dLat], [lon + dLon, lat - dLat], [lon + dLon, lat + dLat], [lon - dLon, lat + dLat], [lon - dLon, lat - dLat]]];
  });
}

// Formato que recibe la interfaz para cada ruta (rutas normales y de práctica).
// ¿La ruta termina sobre una avenida? Se miran los últimos 40 m: si la mayor parte va por una avenida
// mediana, grande o vía rápida, al novato le conviene saber antes que ahí no puede detenerse en la pista.
const FINAL_LLEGADA = 40;
export function llegadaPorAvenida(analisis) {
  const { segmentos = [], distancia: total = 0 } = analisis ?? {};
  const finales = segmentos.filter((s) => s.desde + s.largo > total - FINAL_LLEGADA);
  const metros = (lista) => lista.reduce((m, s) => m + Math.min(s.largo, s.desde + s.largo - (total - FINAL_LLEGADA)), 0);
  const enAvenida = finales.filter((s) => PRINCIPALES.has(s.clase));
  if (!enAvenida.length || metros(enAvenida) < metros(finales) / 2) return null;
  const via = enAvenida.at(-1);
  return { clase: via.clase, nombre: via.via?.nombre ? abreviar(via.via.nombre) : null };
}

function formatearRuta(r, { tipos, vehiculo, red, snapInicio = null, duracionTotal = r.duracion }) {
  const pasos = armarPasos(r.pasos, r.coordenadas, r.analisis);
  // Lugares comprobados para los puntos de paso de Google Maps (server/puntos-paso.js).
  const candidatosPaso = puntosDePaso(r, pasos, red);
  return {
    id: r.origen,
    tipos,
    distanciaMetros: Math.round(r.distancia),
    duracionSegundos: Math.round(r.duracion),
    duracionTotalSegundos: Math.round(duracionTotal),
    // Ritmo personal aplicado (1 = sin ajuste), para mostrarlo y para aprender de los viajes reales.
    ajusteRitmo: r.ajusteRitmo ?? 1,
    subidaMetros: Math.round(r.subida ?? 0),
    bajadaMetros: Math.round(r.bajada ?? 0),
    trafico: r.trafico
      ? { confiable: r.trafico.confiable, duracionSegundos: r.trafico.duracionSegundos, retrasoSegundos: r.trafico.retrasoSegundos }
      : null,
    puntaje: r.puntaje,
    puntosCriticos: puntosCriticos(r, vehiculo, snapInicio),
    // Tramo a pie desde la salida real hasta la entrada a la ciclovía, para dibujarlo en el mapa.
    caminataInicial: snapInicio
      ? {
          metros: snapInicio.distanciaCaminata,
          minutos: snapInicio.minutosCaminata,
          geometria: [[snapInicio.origenLat, snapInicio.origenLon], [snapInicio.lat, snapInicio.lon]].map(([lat, lon]) => [
            Number(lat.toFixed(6)),
            Number(lon.toFixed(6)),
          ]),
        }
      : null,
    pasos,
    geometria: r.coordenadas.map(([lon, lat]) => [Number(lat.toFixed(6)), Number(lon.toFixed(6))]),
    // Para pintar en el mapa qué partes van por ciclovía, calle, avenida o a pie.
    tramosPorClase: tramosPorClase(r.analisis.segmentos),
    llegadaPorAvenida: llegadaPorAvenida(r.analisis),
    puntosDePaso: candidatosPaso,
    enlaceGoogleMaps: enlaceGoogleMaps(r, candidatosPaso).replace('travelmode=driving', vehiculo === 'bici' ? 'travelmode=bicycling' : 'travelmode=driving'),
  };
}

// ----- Tiempos realistas por vehículo -----
// OpenRouteService no conoce las motos eléctricas (se calculan como auto) y su perfil de bici supone unos
// 18 km/h. Para quien está aprendiendo se usan valores más prudentes, sin pedir nada en pantalla:
// - moto eléctrica: ningún paso de la ruta a más de ~40 km/h (90% de un tope típico de 45 km/h);
// - bici o monopatín: unos 15 km/h en lugar de 18.
// Encima se aplica el ritmo personal que la app aprende de los viajes reales (ajusteRitmo, 0,7 a 2).
const VELOCIDAD_MAX_MOTO_ELECTRICA = 45; // km/h
const VELOCIDAD_ORS_BICI = 18; // km/h: promedio medido del perfil cycling-regular en Lima
const VELOCIDAD_BICI = 15; // km/h

export function ajustarDuracion(r, vehiculo, ajusteRitmo = 1) {
  let duracion = r.duracion;
  if (vehiculo === 'bici') duracion *= VELOCIDAD_ORS_BICI / VELOCIDAD_BICI;
  if (vehiculo === 'motoElectrica') {
    const tope = (VELOCIDAD_MAX_MOTO_ELECTRICA * 0.9) / 3.6; // m/s
    const orsPasos = r.pasos.reduce((s, p) => s + (p.duration ?? 0), 0);
    const conTope = r.pasos.reduce((s, p) => s + Math.max(p.duration ?? 0, (p.distance ?? 0) / tope), 0);
    if (orsPasos > 0) duracion *= conTope / orsPasos;
  }
  r.duracionOrs = r.duracion;
  r.ajusteRitmo = ajusteRitmo;
  r.duracion = duracion * ajusteRitmo;
}

export async function planificar(pedido, { red, cfg }) {
  const { origen, destino, salida, depurar, vehiculo = 'auto', nivel = 'principiante', evitar = [], ajusteRitmo = 1, esquivarTrafico = true } = pedido;
  // Puntos que la persona marcó como difíciles en viajes anteriores: las rutas tranquilas los esquivan.
  let zonasExtra = zonasDePuntos(evitar, [origen, destino]);
  // En modo bici, si la salida está sobre una avenida, se ajusta el origen a una ciclovía cercana. No se ajusta el destino:
  // la ciclovía geométricamente más cercana puede ser una vía costera o aislada y obligar a ORS
  // a dar una vuelta larga para entrar en ella. ORS debe calcular el último tramo al destino real.
  let origenRuta = origen;
  let destinoRuta = destino;
  let snapInicio = null;
  if (vehiculo === 'bici') {
    const sO = snapACiclovia(origen, red, destino);
    if (sO) {
      snapInicio = { ...sO, origenLon: origen.lon, origenLat: origen.lat };
      origenRuta = { lon: sO.lon, lat: sO.lat };
    }
  }

  const extremos = [
    [origenRuta.lon, origenRuta.lat],
    [destinoRuta.lon, destinoRuta.lat],
  ];
  const cuerpo = { ...BASE, coordinates: extremos };
  const horario = evaluarHorario(salida, cfg);
  // Saliendo ahora, la ruta no entra en los atascos ni en las calles cerradas de este momento (TomTom).
  // En bici solo se esquivan los cierres: un atasco de autos no frena a quien va por la ciclovía.
  let zonasTrafico = [];
  let esquivados = null;
  if (esquivarTrafico && horario.cuando === 'ahora' && hayKeyTomTom()) {
    const incidentes = zonasDeIncidentes(await incidentesDeLaZona(extremos, { bici: vehiculo === 'bici' }), extremos);
    zonasTrafico = incidentes.zonas;
    zonasExtra = [...zonasExtra, ...zonasTrafico];
    const { cerca, junto } = incidentes;
    if (cerca.atascos || cerca.cierres || junto.salida || junto.llegada) esquivados = { ...cerca, junto };
  }
  const plazo = Date.now() + PLAZO_BUSQUEDA;
  const alternativas = distancia(aMetros(extremos[0]), aMetros(extremos[1])) <= DISTANCIA_ALTERNATIVAS;

  const grandes = new Set(['autopista', 'primaria']);
  const medianas = new Set(['autopista', 'primaria', 'secundaria']);
  let pedidos;
  if (vehiculo === 'bici') {
    // Bicicleta o monopatín (R.M. 127-2021-MTC: solo ciclovías, calles o jirones): nunca por avenidas.
    pedidos = [
      // Sin zonas: el perfil de bici elige por sí mismo las ciclovías, incluso las que van junto a una avenida.
      sinAvenidas(cuerpo, red, extremos, new Set(['autopista']), 'recommended', 'bici-ciclovias', 'cycling-regular', zonasExtra, alternativas, plazo),
      sinAvenidas(cuerpo, red, extremos, medianas, 'recommended', 'bici', 'cycling-regular', zonasExtra, alternativas, plazo),
      sinAvenidas(cuerpo, red, extremos, medianas, 'shortest', 'bici-corta', 'cycling-regular', zonasExtra, alternativas, plazo),
    ];
  } else {
    // La moto eléctrica nunca va por vías rápidas, ni siquiera en la ruta más rápida.
    const base = vehiculo === 'motoElectrica' ? new Set(['autopista']) : new Set();
    const rapida = base.size
      ? sinAvenidas(cuerpo, red, extremos, base, 'fastest', 'rapida', 'driving-car', zonasExtra, alternativas, plazo)
      : conAlternativas('driving-car', zonasTrafico.length ? { ...cuerpo, options: { avoid_polygons: { type: 'MultiPolygon', coordinates: zonasTrafico } } } : cuerpo, 'rapida', plazo)
          .then((rutas) => rutas.map((ruta) => ({ ruta })))
          .catch((error) => {
            if (ERRORES_DE_CUENTA.has(error.codigo)) throw error;
            return [{ descartada: `rapida: ORS no pudo calcularla (${error.message})` }];
          });
    const variantes = {
      principiante: [[grandes, 'shortest', 'sin-grandes-corta'], [medianas, 'shortest', 'sin-medianas-corta']],
      intermedio: [[grandes, 'fastest', 'sin-grandes'], [grandes, 'shortest', 'sin-grandes-corta']],
      normal: [[grandes, 'fastest', 'sin-grandes']],
    }[nivel];
    pedidos = [rapida, ...variantes.map(([clases, pref, id]) => sinAvenidas(cuerpo, red, extremos, clases, pref, id, 'driving-car', zonasExtra, alternativas, plazo))];
  }
  const resultados = (await Promise.all(pedidos)).flat();

  const comparacion = [];
  const candidatas = [];
  for (const v of resultados) {
    if (v.ruta) candidatas.push(v.ruta);
    else comparacion.push({ nota: `descartada: ${v.descartada}` });
  }
  if (!candidatas.length) {
    // Si esquivar los atascos y cierres dejó aislado un punto, se busca otra vez sin esquivarlos.
    if (zonasTrafico.length && !comparacion.some((c) => /tardando|conectarme/.test(c.nota))) {
      return planificar({ ...pedido, esquivarTrafico: false }, { red, cfg });
    }
    // Si todo falló por demora o red, decirlo así: "no hay ruta" sería falso.
    if (comparacion.some((c) => /tardando|conectarme/.test(c.nota))) {
      throw new ErrorServicio('El servicio de rutas está tardando más de lo normal. Intenta otra vez en un momento.', 503, 'tiempo');
    }
    throw new ErrorServicio('No encontré una ruta que evite las avenidas entre esos puntos.', 422);
  }

  for (const ruta of candidatas) {
    ajustarDuracion(ruta, vehiculo, ajusteRitmo);
    ruta.caminataSegundos = (snapInicio?.minutosCaminata ?? 0) * 60;
    ruta.analisis = analizarRuta(ruta.coordenadas, ruta.waytype, red, vehiculo);
  }
  // Cruces y giros se miden contra la misma distancia en todas las candidatas (la más corta): lo que vive
  // la persona es cuántos cruces y giros tiene el viaje, y un rodeo no debe "diluirlos" en más kilómetros.
  const distanciaReferencia = Math.min(...candidatas.map((r) => r.analisis.distancia || Infinity));
  for (const ruta of candidatas) {
    if (Number.isFinite(distanciaReferencia)) ruta.analisis.distanciaReferencia = distanciaReferencia;
    ruta.analisis.giros = analizarGiros(ruta.pasos, ruta.analisis.acumulado, cfg.giros, Number.isFinite(distanciaReferencia) ? distanciaReferencia / 1000 : null);
    ruta.puntaje = calcularPuntaje(ruta.analisis, null, cfg, vehiculo);
  }

  const caminataSegundos = (snapInicio?.minutosCaminata ?? 0) * 60;
  // Con tráfico medido por TomTom (calculado para autos) se aplica el ritmo personal; la moto eléctrica
  // nunca va más rápido que su propio tope.
  const tiempoTotal = (r) => {
    if (!r.trafico?.confiable) return r.duracion + caminataSegundos;
    const conTrafico = r.trafico.duracionSegundos * ajusteRitmo;
    return (vehiculo === 'motoElectrica' ? Math.max(conTrafico, r.duracion) : conTrafico) + caminataSegundos;
  };
  const masRapida = candidatas.reduce((m, r) => (r.duracion < m.duracion ? r : m));
  const tope = cfg.tiempoMaximo[nivel];
  const limite = tiempoTotal(masRapida) * tope.factor + tope.minutosExtra * 60;
  const unicas = [];
  for (const ruta of candidatas.toSorted((a, b) => b.puntaje.valor - a.puntaje.valor || a.duracion - b.duracion)) {
    if (tiempoTotal(ruta) > limite) {
      comparacion.push(resumen(ruta, 'descartada: demora demasiado'));
    } else if (unicas.some((u) => sonIguales(u, ruta))) {
      comparacion.push(resumen(ruta, 'descartada: casi igual a otra'));
    } else {
      unicas.push(ruta);
    }
  }

  let seleccion = [unicas[0]];
  const rapida = unicas.reduce((m, r) => (r.duracion < m.duracion ? r : m));
  const alternativa = unicas.find((r) => r !== unicas[0] && r !== rapida);
  if (alternativa) seleccion.push(alternativa);
  if (rapida !== unicas[0]) seleccion.push(rapida);

  // Tráfico del momento (solo si se sale ahora y hay key de TomTom).
  let trafico = { estado: 'ok', mensaje: null };
  if (vehiculo === 'bici') {
    trafico = { estado: 'no_aplica', mensaje: null };
  } else if (!hayKeyTomTom()) {
    trafico = { estado: 'sin_key', mensaje: 'El tráfico en vivo no está activado (falta TOMTOM_API_KEY).' };
  } else if (horario.cuando !== 'ahora') {
    trafico = { estado: 'hora_elegida', mensaje: 'El tráfico en vivo solo se mide si sales ahora.' };
  } else {
    const mediciones = await Promise.all(seleccion.map((r) => medirTrafico(r.coordenadas, r.distancia)));
    const fallo = mediciones.find((m) => m.error || !m.confiable);
    if (fallo) {
      // Comparar un tiempo con tráfico contra otro sin tráfico engaña: o se mide en todas, o en ninguna.
      const motivo = fallo.error ?? 'TomTom no siguió el mismo recorrido';
      trafico = { estado: 'error', mensaje: `No se pudo medir el tráfico de todas las rutas (${motivo}). Los tiempos no lo incluyen.` };
    } else {
      seleccion.forEach((r, i) => {
        r.trafico = mediciones[i];
        r.puntaje = calcularPuntaje(r.analisis, r.trafico, cfg, vehiculo);
      });
    }
  }

  // Con el tráfico, el orden puede cambiar: se vuelve a elegir con los mismos candidatos.
  // Una ruta que otra supera a la vez en tiempo y en tranquilidad no le sirve a nadie y se quita.
  const tiempo = tiempoTotal;
  const superada = (r, o) =>
    tiempo(o) <= tiempo(r) && o.puntaje.valor >= r.puntaje.valor && (tiempo(o) < tiempo(r) || o.puntaje.valor > r.puntaje.valor);
  for (const r of seleccion.filter((r) => seleccion.some((o) => o !== r && superada(r, o)))) {
    comparacion.push(resumen(r, 'descartada: otra ruta es más rápida y más tranquila'));
  }
  seleccion = seleccion.filter((r) => !seleccion.some((o) => o !== r && superada(r, o)));
  const tranquila = seleccion.toSorted((a, b) => b.puntaje.valor - a.puntaje.valor || tiempo(a) - tiempo(b))[0];
  const rapidaFinal = seleccion.reduce((m, r) => (tiempo(r) < tiempo(m) ? r : m));
  seleccion = [tranquila, ...seleccion.filter((r) => r !== tranquila && r !== rapidaFinal), ...(rapidaFinal !== tranquila ? [rapidaFinal] : [])];

  const rutas = seleccion.map((r) => {
    const tipos = [];
    if (r === tranquila) tipos.push('tranquila');
    if (r === rapidaFinal) tipos.push('rapida');
    if (!tipos.length) tipos.push('alternativa');
    return formatearRuta(r, { tipos, vehiculo, red, snapInicio, duracionTotal: tiempoTotal(r) });
  });

  return {
    rutas,
    horario,
    trafico,
    ...(esquivados ? { esquivados } : {}),
    ...(depurar ? { comparacion: [...seleccion.map((r) => resumen(r, 'elegida')), ...comparacion] } : {}),
  };
}

// ----- Modo práctica -----
// Circuito que sale y vuelve al mismo punto (round_trip de ORS) para practicar cerca de casa. Cada nivel
// agrega una dificultad nueva; se piden 3 circuitos distintos y se elige el que mejor practica ese nivel.

const izquierdas = (r) => r.pasos.filter((p) => p.type === 0 || p.type === 2).length;
const crucesDe = (r, clase) => r.analisis.cruces.filter((c) => c.clase === clase);
const metrosEn = (r, clase) => r.analisis.metrosPorClase[clase] ?? 0;

export const NIVELES_PRACTICA = {
  1: {
    titulo: 'Calles tranquilas, pocos giros a la izquierda',
    meta: 'Acostumbrarte al auto o la moto sin cruzar avenidas.',
    evitar: ['autopista', 'primaria', 'secundaria'],
    valorar: (r) => -15 * r.analisis.cruces.length - 3 * izquierdas(r) - metrosEn(r, 'secundaria') / 20 - metrosEn(r, 'primaria') / 10,
  },
  2: {
    titulo: 'Calles tranquilas con giros a la izquierda',
    meta: 'Practicar giros a la izquierda donde hay poco tráfico.',
    evitar: ['autopista', 'primaria', 'secundaria'],
    valorar: (r) => -15 * r.analisis.cruces.length + 4 * Math.min(izquierdas(r), 5) - metrosEn(r, 'secundaria') / 20 - metrosEn(r, 'primaria') / 10,
  },
  3: {
    titulo: 'Cruzar avenidas medianas',
    meta: 'Cruzar avenidas medianas, mejor con semáforo, sin recorrerlas.',
    evitar: ['autopista', 'primaria'],
    valorar: (r) => {
      const medianas = crucesDe(r, 'secundaria');
      return 6 * Math.min(medianas.length, 3) + 4 * medianas.filter((c) => c.semaforo).length - 12 * crucesDe(r, 'primaria').length - metrosEn(r, 'secundaria') / 25;
    },
  },
  4: {
    titulo: 'Un tramo corto por avenida mediana',
    meta: 'Manejar unas cuadras por una avenida mediana y volver a calles tranquilas.',
    evitar: ['autopista', 'primaria'],
    valorar: (r) => {
      const mediana = metrosEn(r, 'secundaria');
      const enRango = mediana >= 200 && mediana <= 1500 ? 20 : -Math.abs(mediana - 600) / 50;
      return enRango - 12 * crucesDe(r, 'primaria').length - metrosEn(r, 'primaria') / 20;
    },
  },
};

// Velocidad media en calles tranquilas, con esquinas y paradas (ORS suele alargar un poco el circuito).
const METROS_POR_MINUTO = { auto: 220, motoElectrica: 220, bici: 160 };
const CIRCUITOS_POR_NIVEL = 4; // el plan gratuito de ORS admite ~40 rutas por minuto

export async function practicar({ origen, minutos = 20, nivel = 1, vehiculo = 'auto', semilla = 1, evitar = [], ajusteRitmo = 1 }, { red, cfg }) {
  const datosNivel = NIVELES_PRACTICA[nivel] ?? NIVELES_PRACTICA[1];
  const perfil = vehiculo === 'bici' ? 'cycling-regular' : 'driving-car';
  const largo = Math.round(Math.min(12_000, Math.max(2_000, minutos * METROS_POR_MINUTO[vehiculo])));
  const extremos = [
    [origen.lon, origen.lat],
    [origen.lon, origen.lat],
  ];
  const zonas = [...zonasAEvitar(red, extremos, new Set(datosNivel.evitar)), ...zonasDePuntos(evitar, [origen])];
  const opciones = { ...(zonas.length ? { avoid_polygons: { type: 'MultiPolygon', coordinates: zonas } } : {}) };
  if (perfil !== 'driving-car') opciones.avoid_features = ['steps'];

  const intentos = await Promise.all(
    Array.from({ length: CIRCUITOS_POR_NIVEL }, (_, k) => k).map(async (k) => {
      // Cada nivel usa sus propias semillas para que no repita los mismos circuitos.
      const seed = nivel * 1000 + semilla + k;
      try {
        const fc = await pedirRutas(perfil, {
          ...BASE,
          coordinates: [extremos[0]],
          options: { ...opciones, round_trip: { length: largo, points: 3, seed } },
        });
        return leerRuta(fc.features[0], `practica-${nivel}-${seed}`);
      } catch (error) {
        if (ERRORES_DEFINITIVOS.has(error.codigo) && error.codigo !== 2009 && error.codigo !== 2010) throw error;
        return null;
      }
    }),
  );
  const candidatas = intentos.filter(Boolean);
  if (!candidatas.length) throw new ErrorServicio('No pude armar un circuito de práctica desde ese punto. Prueba desde otra calle.', 422);

  for (const r of candidatas) {
    ajustarDuracion(r, vehiculo, ajusteRitmo);
    r.analisis = analizarRuta(r.coordenadas, r.waytype, red, vehiculo);
    r.analisis.giros = analizarGiros(r.pasos, r.analisis.acumulado, cfg.giros);
    r.puntaje = calcularPuntaje(r.analisis, null, cfg, vehiculo);
  }
  const elegida = candidatas.toSorted((a, b) => datosNivel.valorar(b) - datosNivel.valorar(a))[0];
  // Lo que de verdad trae el circuito elegido: en barrios rodeados de avenidas no siempre se puede evitar todo.
  const nIzq = izquierdas(elegida);
  const nCruces = elegida.analisis.cruces.length;
  const conSemaforo = elegida.analisis.cruces.filter((c) => c.semaforo).length;
  const enAvenida = Math.round(metrosEn(elegida, 'secundaria') + metrosEn(elegida, 'primaria'));
  const resumen = [
    `${nIzq} ${nIzq === 1 ? 'giro' : 'giros'} a la izquierda`,
    nCruces ? `${nCruces} ${nCruces === 1 ? 'cruce' : 'cruces'} de avenida${conSemaforo ? ` (${conSemaforo} con semáforo)` : ''}` : 'sin cruces de avenida',
    enAvenida >= 80 ? `${formatoDistancia(enAvenida)} por avenida` : null,
  ].filter(Boolean).join(' · ');
  return {
    nivel: Number(nivel) in NIVELES_PRACTICA ? Number(nivel) : 1,
    titulo: datosNivel.titulo,
    meta: datosNivel.meta,
    resumen,
    siguienteSemilla: semilla + CIRCUITOS_POR_NIVEL,
    girosIzquierda: izquierdas(elegida),
    ruta: formatearRuta(elegida, { tipos: ['practica'], vehiculo, red }),
  };
}

// ----- Tramo siguiente (solo para estimar la batería) -----
// Después de llegar, la persona puede seguir a otro lugar. Se pide una sola ruta, parecida a la tranquila
// (sin avenidas grandes, o sin avenidas en bici), para saber km y subidas. No se puntúa ni se guía.
export async function tramoSiguiente({ desde, hasta, vehiculo = 'motoElectrica', evitar = [] }, { red }) {
  const extremos = [
    [desde.lon, desde.lat],
    [hasta.lon, hasta.lat],
  ];
  const { extra_info, ...sinExtras } = BASE;
  const cuerpo = { ...sinExtras, instructions: false, coordinates: extremos };
  const bici = vehiculo === 'bici';
  const clases = bici ? new Set(['autopista', 'primaria', 'secundaria']) : new Set(['autopista', 'primaria']);
  const perfil = bici ? 'cycling-regular' : 'driving-car';
  const zonasExtra = zonasDePuntos(evitar, [desde, hasta]);
  let { ruta } = await sinAvenidas(cuerpo, red, extremos, clases, bici ? 'recommended' : 'shortest', 'siguiente', perfil, zonasExtra);
  // Si las zonas dejan aislado un punto, se acepta la ruta sin zonas: sigue sirviendo para estimar.
  ruta ??= (await sinAvenidas(cuerpo, red, extremos, new Set(['autopista']), 'recommended', 'siguiente', perfil)).ruta;
  if (!ruta) throw new ErrorServicio('No pude calcular el tramo siguiente.', 502);
  return { distanciaMetros: Math.round(ruta.distancia), subidaMetros: Math.round(ruta.subida), bajadaMetros: Math.round(ruta.bajada) };
}
