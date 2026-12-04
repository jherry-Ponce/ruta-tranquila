import { enlaceWhatsApp, mensajeEnCamino, mensajeLlegue, candidatosDePasos, elegirPuntosDePaso, puntoEnMetros, maxPuntosDePaso } from './enlaces.js';

// Modo viaje: sigue tu ubicación sobre la ruta y te guía por voz. La ubicación se queda en el celular.
// "Ensayo" recorre la ruta solo, a velocidad rápida, para escuchar la guía antes de salir.

const M_LAT = 110_574;
const M_LON = 111_320 * Math.cos((-12.05 * Math.PI) / 180);
const aXY = ([lat, lon]) => [lon * M_LON, lat * M_LAT];

const AVISO_LEJOS = 200; // m antes de una maniobra
const AVISO_AHORA = 35;
const AVISO_CRITICO = 150;
const FUERA_DE_RUTA = 40; // m de distancia a la ruta
// Atasco detectado con el propio GPS (gratis, sin consultar servicios): casi detenido mucho rato sobre la ruta.
const ATASCO_METROS = 60; // avanzar menos que esto...
const ATASCO_SEGUNDOS = 120; // ...durante este tiempo
const ATASCO_SEGUNDOS_CRUCE = 180; // junto a un cruce puede ser un semáforo largo
const ATASCO_ENTRE_BUSQUEDAS = 5 * 60_000;
const ATASCO_MAXIMO = 2; // por viaje: no insistir si no hay salida mejor
const PASO_ENSAYO = 40; // m por segundo en el ensayo

// Las abreviaturas se leen mal en voz alta.
const paraVoz = (t) =>
  t.replace(/\bav\./gi, 'Avenida').replace(/\bjr\./gi, 'Jirón').replace(/\bpsje\./gi, 'Pasaje').replace(/\bprol\./gi, 'Prolongación');

// Dentro de la app Android (Capacitor) hay GPS y voz nativos, que siguen funcionando con la pantalla
// apagada. En el navegador se usan los de la web.
// La web se carga desde Vercel sin la librería de Capacitor: no existe `Capacitor.registerPlugin`, solo las
// funciones del puente que la app inyecta (`nativePromise` para llamadas y `nativeCallback` para avisos repetidos).
const capacitor = typeof window !== 'undefined' ? window.Capacitor : undefined;
const nativo = capacitor?.isNativePlatform?.() === true && typeof capacitor.nativePromise === 'function';
const llamarNativo = (plugin, metodo, opciones = {}) => window.Capacitor.nativePromise(plugin, metodo, opciones);
const seguirNativo = (plugin, metodo, opciones, aviso) => window.Capacitor.nativeCallback(plugin, metodo, opciones, aviso);

let idiomaNativo = null;
async function hablarNativo(texto, urgente) {
  idiomaNativo ??= (async () => {
    for (const lang of ['es-PE', 'es-419', 'es-US', 'es-MX', 'es-ES']) {
      try {
        if ((await llamarNativo('TextToSpeech', 'isLanguageSupported', { lang })).supported) return lang;
      } catch {
        // Se prueba el siguiente.
      }
    }
    return 'es-ES';
  })();
  try {
    // queueStrategy: 0 corta lo que se está diciendo, 1 lo pone en cola.
    await llamarNativo('TextToSpeech', 'speak', { text: paraVoz(texto), lang: await idiomaNativo, rate: 1, queueStrategy: urgente ? 0 : 1 });
  } catch (error) {
    console.warn('Voz nativa:', error);
  }
}

function callar() {
  if (nativo) llamarNativo('TextToSpeech', 'stop').catch(() => {});
  else window.speechSynthesis?.cancel();
}

function hablar(texto, urgente = false) {
  if (nativo) return void hablarNativo(texto, urgente);
  if (!('speechSynthesis' in window)) return;
  if (urgente) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(paraVoz(texto));
  const voces = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('es'));
  u.voice = ['es-PE', 'es-419', 'es-US', 'es-MX', 'es-ES'].map((l) => voces.find((v) => v.lang === l)).find(Boolean) ?? voces[0] ?? null;
  u.lang = u.voice?.lang ?? 'es-PE';
  speechSynthesis.speak(u);
}

const redondear = (m) => (m > 100 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10);

const MANTENER_PARA_SALIR = 2000; // ms: en modo bolsillo, mantener presionado para volver

// Ubica un punto sobre la ruta (P y acumulado en metros). Normalmente busca cerca de donde ibas para
// no saltar a otro tramo; con `amplia` busca en todo lo que falta, porque al volver a encender la
// pantalla la persona pudo avanzar mucho sin que el navegador recibiera el GPS.
export function proyectarEnRuta(P, acumulado, xy, recorrido, amplia = false) {
  let mejor = { d: Infinity, s: recorrido };
  for (let i = 0; i < P.length - 1; i++) {
    if (acumulado[i + 1] < recorrido - 200 || (!amplia && acumulado[i] > recorrido + 1000)) continue;
    const [a, b] = [P[i], P[i + 1]];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((xy[0] - a[0]) * dx + (xy[1] - a[1]) * dy) / l2));
    const d = Math.hypot(xy[0] - a[0] - t * dx, xy[1] - a[1] - t * dy);
    if (d < mejor.d) mejor = { d, s: acumulado[i] + t * Math.sqrt(l2) };
  }
  return mejor;
}

// Enlace para seguir lo que falta de la ruta con Google Maps, que sí guía con la pantalla apagada y se ve
// en la pantalla del carro (Android Auto). Sin origen, Google Maps parte de la ubicación actual. Los puntos
// de paso van en los giros clave de lo que falta: hasta 9 en Android (abre la app de Maps) y 3 en otros.
// candidatos: los lugares que el servidor comprobó con el mapa de vías (ruta.puntosDePaso, con lat y lon);
// sin ellos se usan las maniobras de los pasos en su lugar ideal.
export function enlaceSeguirEnGoogle(geometria, acumulado, recorrido, modo = 'driving', pasos = [], maximo = maxPuntosDePaso(), candidatos = null) {
  const total = acumulado.at(-1);
  const fmt = ([lat, lon]) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const q = new URLSearchParams({ api: '1', destination: fmt(geometria.at(-1)), travelmode: modo, dir_action: 'navigate' });
  const lista = candidatos ?? candidatosDePasos(pasos, total);
  const metros = elegirPuntosDePaso(lista, total, { desde: recorrido, maximo });
  const punto = (m) => {
    const c = lista.find((p) => p.m === m);
    return c?.lat !== undefined ? [c.lat, c.lon] : puntoEnMetros(geometria, acumulado, m);
  };
  if (metros.length) q.set('waypoints', metros.map((m) => fmt(punto(m))).join('|'));
  return `https://www.google.com/maps/dir/?${q}`;
}

// Hacia dónde avanza la ruta en el metro `s` (grados: 0 = norte, 90 = este), mirando unos metros adelante
// para que la flecha no tiemble en cada vértice. P en metros [x este, y norte].
export function rumboEnRuta(P, acumulado, s, adelante = 25) {
  const total = acumulado.at(-1);
  const punto = (m) => {
    const i = Math.max(0, Math.min(P.length - 2, acumulado.findIndex((a) => a >= m) - 1));
    const t = Math.max(0, Math.min(1, (m - acumulado[i]) / (acumulado[i + 1] - acumulado[i] || 1)));
    return [P[i][0] + t * (P[i + 1][0] - P[i][0]), P[i][1] + t * (P[i + 1][1] - P[i][1])];
  };
  const desde = Math.max(0, Math.min(s, total - adelante));
  const [a, b] = [punto(desde), punto(Math.min(total, desde + adelante))];
  return ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;
}

// Lo que se manda a la pantalla del carro (Android Auto, plugin VoyTranquiAuto de la app) con cada lectura
// del GPS. `aviso` reemplaza la indicación cuando no hay maniobra (por ejemplo, fuera de la ruta).
export function datosParaAuto({ siguiente = null, faltan = 0, aviso = null, lat, lon, rumbo = 0, recorrido = 0, total = 0, duracion = 0 }) {
  const resta = Math.max(0, total - recorrido);
  return {
    instruccion: siguiente?.maniobra ?? aviso ?? null,
    tipo: siguiente && Number.isInteger(siguiente.tipo) ? siguiente.tipo : null,
    distancia: siguiente ? Math.max(0, Math.round(faltan)) : null,
    restanteMetros: Math.round(resta),
    restanteSegundos: total > 0 ? Math.round((duracion * resta) / total) : null,
    lat,
    lon,
    rumbo: Math.round(rumbo),
    recorrido: Math.round(recorrido),
  };
}

// Opciones: alRecalcular(pos) recálculo manual; alDesviarse(pos) → Promise<ruta> recálculo automático;
// alOpinar(opinion) guarda la opinión del viaje; alLlegar(medicion) recibe el tiempo real para aprender el ritmo; alTerminar() al cerrar; destino: nombre para los mensajes;
// practica: { nivel } si es un circuito de práctica.
export function iniciarViaje(rutaInicial, { mapa, el, ensayo, alRecalcular, alTerminar, alDesviarse, alOpinar, alLlegar, alMarcarLugar, destino = '', practica = null, avisoInicial = '', avisoLlegada = '' }) {
  // La ruta se puede reemplazar a mitad de camino (recálculo automático) sin cortar la guía.
  let ruta, P, acumulado, total, pasos, criticos;
  let recorrido = 0;
  // Android Auto: en la app, la guía también se ve en la pantalla del carro. Si el APK instalado no
  // tiene el plugin (versiones anteriores), el primer pedido falla y no se vuelve a intentar.
  let auto = nativo;
  const llamarAuto = (metodo, opciones = {}) => {
    if (!auto) return;
    llamarNativo('VoyTranquiAuto', metodo, opciones).catch(() => {
      auto = false;
    });
  };
  let escuchaAuto = null;
  if (auto) {
    try {
      // El botón "Terminar" del carro cierra el viaje como el del celular.
      escuchaAuto = seguirNativo('VoyTranquiAuto', 'addListener', { eventName: 'terminar' }, (_, error) => {
        if (error) auto = false;
        else terminar(true, true);
      });
    } catch {
      auto = false;
    }
  }
  function cargarRuta(nueva) {
    ruta = nueva;
    P = ruta.geometria.map(aXY);
    acumulado = [0];
    for (let i = 1; i < P.length; i++) acumulado.push(acumulado[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    total = acumulado.at(-1);
    pasos = ruta.pasos.map((p) => ({ ...p, dichoLejos: false, dichoAhora: false }));
    criticos = ruta.puntosCriticos.filter((p) => p.tipo !== 'trafico').map((p) => ({ ...p, dicho: false }));
    recorrido = 0;
    llamarAuto('iniciar', { destino, ensayo: Boolean(ensayo), geometria: ruta.geometria });
  }
  cargarRuta(rutaInicial);

  let fueraDesde = null;
  let ultimoAvisoFuera = 0;
  let terminado = false;
  let bloqueo = null;
  let buscarEnTodo = false; // tras volver a encender la pantalla
  let repetirSiguiente = false;
  let fraseRetomar = 'Retomando la guía.';
  let recalculando = false;
  // Para aprender el ritmo real: solo viajes completos, sin recálculo ni pausas largas del GPS.
  let inicioMovimiento = null;
  let recorridoInicio = 0;
  let ultimaUbicacion = null;
  let huboPausa = false;
  let rutaCambiada = false;
  // Último avance real sobre la ruta, para notar si llevas mucho rato casi detenido.
  let avance = null;
  let ultimoAtasco = 0;
  let atascosDetectados = 0;
  // Tu posición es una flecha que apunta hacia donde vas, como en los navegadores del auto.
  const marcador = L.marker(rutaInicial.geometria[0], {
    icon: L.divIcon({
      className: 'flecha-viaje',
      html: '<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19"/><path d="M22 9l9 23-9-5-9 5z"/></svg>',
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    }),
    interactive: false,
    keyboard: false,
    zIndexOffset: 1000,
  }).addTo(mapa);
  let rumbo = rumboEnRuta(P, acumulado, 0);
  // Giro del mapa (plugin leaflet-rotate; si no cargó, el mapa queda con el norte arriba). El plugin gira el
  // mapa `bearing` grados en sentido horario, así que para que tu calle quede hacia arriba va 360 − rumbo.
  const puedeGirar = typeof mapa.setBearing === 'function';
  const giroMapa = () => (puedeGirar ? mapa.getBearing() : 0);
  // Dirección de avance tal como se ve en la pantalla (0 = hacia arriba).
  const rumboEnPantalla = () => rumbo + giroMapa();
  let rumboMostrado = rumboEnPantalla(); // acumulado sin cortar en 360, para que la flecha gire por el lado corto
  let ultimoXY = null;
  function girarFlecha() {
    rumboMostrado += ((((rumboEnPantalla() - rumboMostrado) % 360) + 540) % 360) - 180;
    const svg = marcador.getElement()?.querySelector('svg');
    if (svg) svg.style.transform = `rotate(${rumboMostrado}deg)`;
  }
  girarFlecha();

  // Seguir tu posición (como Google Maps): el mapa gira para que la calle por la que vas quede hacia arriba,
  // te mantiene a la vista, algo atrás del centro para ver más camino por delante, y nunca detrás de la barra
  // del viaje. Si mueves el mapa con el dedo deja de seguirte y aparece "Centrar" para volver.
  let siguiendo = true;
  function centrar(animar = true) {
    if (!posicionActual) return;
    if (puedeGirar) {
      const giro = (360 - rumbo) % 360;
      if (Math.abs(((giro - mapa.getBearing() + 540) % 360) - 180) > 2) mapa.setBearing(giro);
    }
    const tam = mapa.getSize();
    const rMapa = mapa.getContainer().getBoundingClientRect();
    const rCaja = caja.getBoundingClientRect();
    let [x0, y0, x1, y1] = [0, 0, tam.x, tam.y];
    if (!caja.hidden && rCaja.height) {
      if (rCaja.width >= rMapa.width * 0.8) y1 = Math.max(tam.y * 0.4, Math.min(tam.y, rCaja.top - rMapa.top));
      else x0 = Math.min(tam.x * 0.6, Math.max(0, rCaja.right - rMapa.left)); // escritorio: barra a la izquierda
    }
    const rad = (rumboEnPantalla() * Math.PI) / 180;
    const corrimiento = 0.25 * Math.min(x1 - x0, y1 - y0);
    const objetivo = L.point((x0 + x1) / 2 - Math.sin(rad) * corrimiento, (y0 + y1) / 2 + Math.cos(rad) * corrimiento);
    const actual = mapa.latLngToContainerPoint([posicionActual.lat, posicionActual.lon]);
    mapa.panBy(actual.subtract(objetivo), { animate: animar, duration: 0.5 });
  }
  const botonCentrar = el('button', { type: 'button', class: 'viaje-centrar', hidden: true, 'aria-label': 'Centrar el mapa en tu ubicación' });
  botonCentrar.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 18-7-4-7 4z"/></svg><span>Centrar</span>';
  botonCentrar.addEventListener('click', () => {
    siguiendo = true;
    botonCentrar.hidden = true;
    if (mapa.getZoom() < 16) mapa.setZoom(17, { animate: false });
    centrar(false);
    girarFlecha();
  });
  const alMoverConElDedo = () => {
    siguiendo = false;
    botonCentrar.hidden = false;
  };
  mapa.on('dragstart', alMoverConElDedo);

  const caja = document.getElementById('viaje');
  const instruccion = el('p', { class: 'viaje-instruccion' }, 'Preparando…');
  const detalle = el('p', { class: 'viaje-detalle' });
  const botonRecalcular = el('button', { type: 'button', class: 'boton-secundario', hidden: true, onclick: () => { terminar(false); alRecalcular(posicionActual); } }, 'Recalcular desde aquí');
  const modoGoogle = ruta.enlaceGoogleMaps?.includes('travelmode=bicycling') ? 'bicycling' : 'driving';
  const enlaceGoogle = el(
    'a',
    { class: 'viaje-google', target: '_blank', rel: 'noopener noreferrer', href: ruta.enlaceGoogleMaps ?? '#' },
    'Seguir con Google Maps (guía con la pantalla apagada)',
  );
  // El enlace se arma al tocarlo, con lo que falta del recorrido. Nuestra guía termina para que no
  // hablen dos voces a la vez.
  enlaceGoogle.addEventListener('click', () => {
    enlaceGoogle.href = enlaceSeguirEnGoogle(ruta.geometria, acumulado, recorrido, modoGoogle, pasos, maxPuntosDePaso(), ruta.puntosDePaso);
    terminar(true);
  });
  // También en el ensayo, para probarlo en casa antes de salir.
  // En la app no hace falta: la guía sigue con la pantalla apagada.
  const botonBolsillo = el('button', { type: 'button', class: 'boton-secundario', hidden: nativo, onclick: () => activarBolsillo() }, 'Modo bolsillo');
  // Avisar a la familia por WhatsApp con la hora estimada de llegada (se arma al tocarlo).
  const botonAvisar = el('a', { class: 'boton-secundario boton-avisar', target: '_blank', rel: 'noopener noreferrer', href: '#' }, 'Avisar');
  botonAvisar.addEventListener('click', () => {
    const duracion = ruta.duracionTotalSegundos ?? ruta.duracionSegundos ?? 0;
    botonAvisar.href = enlaceWhatsApp(mensajeEnCamino(destino, duracion * (1 - recorrido / (total || 1))));
  });
  caja.replaceChildren(
    el(
      'p',
      { class: 'viaje-seguridad' },
      ensayo
        ? 'Ensayo: la guía avanza sola para que la escuches antes de salir.'
        : nativo
          ? 'Pon el celular en un soporte. Si se cae o tienes que guardarlo, puedes apagar la pantalla: la guía sigue por voz.'
          : 'Pon el celular en un soporte. Si tienes que guardarlo, toca "Modo bolsillo" y no apagues la pantalla con el botón: apagada, el navegador deja de recibir tu ubicación.',
    ),
    instruccion,
    detalle,
    el(
      'div',
      { class: 'viaje-botones' },
      botonRecalcular,
      botonBolsillo,
      !ensayo && !practica && botonAvisar,
      el('button', { type: 'button', class: 'boton-principal', onclick: () => terminar(true, true) }, 'Terminar'),
    ),
    ...(ensayo ? [] : [enlaceGoogle]),
    botonCentrar,
  );
  caja.hidden = false;
  let posicionActual = null;

  function actualizar(lat, lon) {
    if (terminado) return;
    posicionActual = { lat, lon };
    const ahora = Date.now();
    if (ultimaUbicacion && ahora - ultimaUbicacion > 120_000) huboPausa = true; // p. ej. pantalla apagada en la web
    ultimaUbicacion = ahora;
    marcador.setLatLng([lat, lon]);
    const xy = aXY([lat, lon]);
    const { d, s } = proyectarEnRuta(P, acumulado, xy, recorrido, buscarEnTodo);
    buscarEnTodo = false;
    // Sobre la ruta, la flecha sigue su dirección (estable aunque el GPS salte); fuera de ella, la de tu avance.
    if (d <= FUERA_DE_RUTA) rumbo = rumboEnRuta(P, acumulado, Math.max(recorrido, s));
    else if (ultimoXY && Math.hypot(xy[0] - ultimoXY[0], xy[1] - ultimoXY[1]) > 8)
      rumbo = ((Math.atan2(xy[0] - ultimoXY[0], xy[1] - ultimoXY[1]) * 180) / Math.PI + 360) % 360;
    if (!ultimoXY || Math.hypot(xy[0] - ultimoXY[0], xy[1] - ultimoXY[1]) > 8) ultimoXY = xy;
    if (siguiendo) centrar(); // primero, porque puede girar el mapa
    girarFlecha();

    const paraAuto = { lat, lon, rumbo, total, duracion: ruta.duracionSegundos ?? 0 };
    if (d > FUERA_DE_RUTA) {
      llamarAuto('actualizar', datosParaAuto({ ...paraAuto, recorrido, aviso: recalculando ? 'Buscando otra ruta tranquila…' : 'Te saliste de la ruta' }));
      fueraDesde ??= Date.now();
      if (Date.now() - fueraDesde > 8000 && !recalculando && Date.now() - ultimoAvisoFuera > 45000) {
        ultimoAvisoFuera = Date.now();
        if (alDesviarse && !ensayo) {
          recalcularSolo();
        } else {
          hablar('Te saliste de la ruta. Cuando puedas, estaciónate en un lugar seguro y revisa el mapa.', true);
          mostrarFueraDeRuta();
        }
      }
      return;
    }
    if (fueraDesde && botonRecalcular.hidden === false) hablar('Volviste a la ruta.');
    fueraDesde = null;
    botonRecalcular.hidden = true;
    recorrido = Math.max(recorrido, s);
    if (!avance || recorrido - avance.metros >= ATASCO_METROS) avance = { hora: ahora, metros: recorrido };
    // También con cada lectura del GPS: con la pantalla apagada, Android puede frenar el reloj de la página.
    else revisarAtasco();
    if (!inicioMovimiento && recorrido > 30) {
      inicioMovimiento = ahora;
      recorridoInicio = recorrido;
    }

    if (total - recorrido < 25) return llegar();

    for (const c of criticos) {
      const faltan = c.metros - recorrido;
      if (!c.dicho && faltan <= AVISO_CRITICO && faltan > -20) {
        c.dicho = true;
        hablar(`Atención: en ${redondear(Math.max(faltan, 10))} metros, ${c.titulo.toLowerCase()}. ${c.detalle}`);
      }
    }

    const siguiente = pasos.find((p) => p.inicioMetros > recorrido + 5);
    if (!siguiente) return llamarAuto('actualizar', datosParaAuto({ ...paraAuto, recorrido, aviso: 'Llegando a tu destino' }));
    const faltan = siguiente.inicioMetros - recorrido;
    llamarAuto('actualizar', datosParaAuto({ ...paraAuto, recorrido, siguiente, faltan }));
    instruccion.textContent = siguiente.maniobra;
    detalle.textContent = `En ${redondear(faltan)} m${siguiente.avisos[0] ? ` · ${siguiente.avisos[0]}` : ''}`;
    let acabaDeRetomar = false;
    if (repetirSiguiente) {
      // Al retomar (pantalla encendida de nuevo o ruta nueva) se repite la próxima indicación.
      repetirSiguiente = false;
      const frase = fraseRetomar;
      fraseRetomar = 'Retomando la guía.';
      if (faltan > AVISO_AHORA) {
        siguiente.dichoLejos = true;
        hablar(`${frase} En ${redondear(faltan)} metros, ${siguiente.maniobra.charAt(0).toLowerCase()}${siguiente.maniobra.slice(1)}.`, true);
        return;
      }
      hablar(frase, true);
      acabaDeRetomar = true;
    }
    if (!siguiente.dichoAhora && faltan <= AVISO_AHORA) {
      siguiente.dichoAhora = siguiente.dichoLejos = true;
      hablar(`Ahora, ${siguiente.maniobra.charAt(0).toLowerCase()}${siguiente.maniobra.slice(1)}.`, !acabaDeRetomar);
    } else if (!siguiente.dichoLejos && faltan <= AVISO_LEJOS) {
      siguiente.dichoLejos = true;
      hablar(`En ${redondear(faltan)} metros, ${siguiente.maniobra.charAt(0).toLowerCase()}${siguiente.maniobra.slice(1)}.`);
    }
  }

  function mostrarFueraDeRuta() {
    instruccion.textContent = 'Te saliste de la ruta';
    detalle.textContent = 'Estaciónate en un lugar seguro y toca "Recalcular desde aquí".';
    botonRecalcular.hidden = false;
  }

  // Recálculo automático: busca otra ruta tranquila desde donde estás, sin que toques el celular.
  async function recalcularSolo() {
    recalculando = true;
    hablar('Tranquilo, te desviaste. Busco otra ruta tranquila desde aquí; sigue con calma.', true);
    instruccion.textContent = 'Buscando otra ruta tranquila…';
    detalle.textContent = 'Sigue con calma; no hace falta tocar el celular.';
    try {
      const nueva = await alDesviarse(posicionActual);
      if (terminado) return;
      if (!nueva) throw new Error('Sin ruta nueva');
      cargarRuta(nueva);
      rutaCambiada = true;
      fueraDesde = null;
      botonRecalcular.hidden = true;
      buscarEnTodo = true;
      repetirSiguiente = true;
      fraseRetomar = 'Listo, encontré otra ruta tranquila.';
      if (posicionActual) actualizar(posicionActual.lat, posicionActual.lon);
    } catch {
      if (terminado) return;
      hablar('No pude buscar otra ruta. Cuando puedas, estaciónate en un lugar seguro y revisa el mapa.', true);
      mostrarFueraDeRuta();
    } finally {
      recalculando = false;
    }
  }

  // ¿Atasco? Si llevas mucho rato casi detenido sobre la ruta, busca por dónde salir sin que toques el
  // celular. Si no hay un camino mejor, lo dice y sigue con la misma ruta.
  function revisarAtasco() {
    if (terminado || ensayo || !alDesviarse || recalculando || !avance || !inicioMovimiento || fueraDesde) return;
    if (!nativo && document.hidden) return; // en la web, con la pantalla apagada la guía está en pausa
    if (atascosDetectados >= ATASCO_MAXIMO || Date.now() - ultimoAtasco < ATASCO_ENTRE_BUSQUEDAS) return;
    if (total - recorrido < 300) return; // llegando: no vale la pena cambiar de camino
    const junto = criticos.some((c) => c.tipo === 'cruce' && Math.abs(c.metros - recorrido) < 60);
    if (Date.now() - avance.hora < (junto ? ATASCO_SEGUNDOS_CRUCE : ATASCO_SEGUNDOS) * 1000) return;
    ultimoAtasco = Date.now();
    atascosDetectados++;
    salirDelAtasco();
  }
  const relojAtasco = setInterval(revisarAtasco, 15_000);

  // ¿La ruta nueva es la misma que ya llevas? (sus puntos quedan sobre lo que te falta recorrer)
  function mismaRuta(nueva) {
    const puntos = nueva.geometria.filter((_, i) => i % 5 === 0).slice(0, 60);
    const sobre = puntos.filter((p) => proyectarEnRuta(P, acumulado, aXY(p), recorrido, true).d <= 25).length;
    return sobre >= 0.9 * puntos.length;
  }

  async function salirDelAtasco() {
    recalculando = true;
    hablar('Parece que hay tráfico aquí. Busco por dónde salir; sigue con calma.', true);
    try {
      const nueva = await alDesviarse(posicionActual);
      if (terminado || !nueva) return;
      if (mismaRuta(nueva)) {
        hablar('No encontré un camino mejor. Sigue por aquí con paciencia.');
        return;
      }
      cargarRuta(nueva);
      rutaCambiada = true;
      avance = null;
      buscarEnTodo = true;
      repetirSiguiente = true;
      fraseRetomar = 'Listo, encontré otra ruta para salir del tráfico.';
      if (posicionActual) actualizar(posicionActual.lat, posicionActual.lon);
    } catch {
      // Sin respuesta: se sigue con la misma ruta.
    } finally {
      recalculando = false;
    }
  }

  // Compara el tiempo real con el estimado para que la app aprenda tu ritmo.
  function medirRitmo() {
    if (ensayo || rutaCambiada || huboPausa || !inicioMovimiento || !alLlegar || total < 1000) return;
    const segundosEstimados = (ruta.duracionSegundos ?? 0) * ((total - recorridoInicio) / total);
    if (segundosEstimados < 120) return;
    try {
      alLlegar({ segundosReales: (Date.now() - inicioMovimiento) / 1000, segundosEstimados, ajusteAplicado: ruta.ajusteRitmo ?? 1 });
    } catch (error) {
      console.warn('Al medir el ritmo:', error);
    }
  }

  function llegar() {
    medirRitmo();
    hablar(practica ? '¡Terminaste la práctica! Bien hecho.' : `Llegaste a tu destino.${avisoLlegada ? ` ${avisoLlegada}` : ''}`, true);
    detenerSeguimiento(false);
    if (ensayo || !alOpinar) {
      instruccion.textContent = practica ? 'Práctica terminada' : 'Llegaste a tu destino';
      detalle.textContent = '';
      setTimeout(cerrar, 4000);
      return;
    }
    mostrarOpinion(true);
  }

  // "¿Qué tal estuvo?": una valoración y los puntos difíciles, que se evitarán en las próximas rutas.
  function mostrarOpinion(llego) {
    const pasados = criticos.filter((c) => (c.tipo === 'cruce' || c.tipo === 'tramo') && c.metros <= recorrido + 30);
    let valoracion = null;
    const elegidos = new Set();
    const opciones = [
      ['tranquilo', '😌 Tranquilo'],
      ['normal', '🙂 Normal'],
      ['estresante', '😰 Estresante'],
    ];
    const botones = opciones.map(([valor, texto]) =>
      el('button', { type: 'button', class: 'boton-opinion', 'aria-pressed': 'false', 'data-valor': valor }, texto),
    );
    botones.forEach((b) =>
      b.addEventListener('click', () => {
        valoracion = b.dataset.valor;
        botones.forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
      }),
    );
    const lista = pasados.length
      ? el(
          'ul',
          { class: 'opinion-puntos' },
          pasados.map((c, k) =>
            el(
              'li',
              {},
              el(
                'label',
                {},
                el('input', { type: 'checkbox', onchange: (ev) => (ev.target.checked ? elegidos.add(k) : elegidos.delete(k)) }),
                ` ${c.titulo}`,
              ),
            ),
          ),
        )
      : null;
    const listo = (luego) => {
      if (valoracion || elegidos.size) {
        try {
          alOpinar({
            valoracion,
            llego,
            practica: practica ? practica.nivel : null,
            metros: Math.round(recorrido),
            dificiles: [...elegidos].map((k) => ({ lat: pasados[k].lat, lon: pasados[k].lon, titulo: pasados[k].titulo, motivo: 'dificil' })),
          });
        } catch (error) {
          console.warn('Al guardar la opinión:', error);
        }
      }
      cerrar();
      try {
        luego?.();
      } catch (error) {
        console.warn('Al marcar un lugar:', error);
      }
    };
    // Un lugar inseguro no tiene por qué ser un cruce: se marca tocando el mapa, ya con el viaje cerrado.
    const marcarInseguro =
      alMarcarLugar &&
      el('button', { type: 'button', class: 'enlace-boton opinion-inseguro', onclick: () => listo(alMarcarLugar) }, '¿Te sentiste inseguro en alguna parte? Márcala en el mapa');
    const avisarLlegue = el(
      'a',
      { class: 'boton-secundario boton-avisar', target: '_blank', rel: 'noopener noreferrer', href: enlaceWhatsApp(mensajeLlegue(destino)) },
      'Avisar que llegué',
    );
    caja.replaceChildren(
      el('p', { class: 'viaje-instruccion' }, llego ? (practica ? '¡Práctica terminada! 👏' : 'Llegaste 🙂') : 'Viaje terminado'),
      el('p', { class: 'viaje-detalle' }, '¿Qué tal estuvo?'),
      el('div', { class: 'opinion-valores' }, botones),
      lista && el('p', { class: 'viaje-detalle' }, '¿Algún punto fue difícil? Márcalo y lo evitaré la próxima vez:'),
      lista,
      marcarInseguro,
      el('div', { class: 'viaje-botones' }, llego && !practica && avisarLlegue, el('button', { type: 'button', class: 'boton-principal', onclick: () => listo() }, 'Listo')),
    );
    caja.classList.add('viaje-opinion');
  }

  // La pantalla debe quedar encendida: con la pantalla apagada el navegador deja de dar la ubicación.
  const pedirBloqueo = async () => {
    try {
      bloqueo = await navigator.wakeLock?.request('screen');
    } catch {
      // No disponible: la guía sigue, pero conviene desactivar el bloqueo automático.
    }
  };
  // Con la pantalla apagada el navegador congela la página: no hay GPS ni voz. Al ocultarse se intenta
  // avisar por voz (en algunos celulares alcanza a sonar) y al volver se retoma desde donde estés.
  const alCambiarVisibilidad = () => {
    // En la app el GPS y la voz nativos no se pausan.
    if (terminado || ensayo || nativo) return;
    if (document.visibilityState === 'hidden') {
      hablar('La guía queda en pausa mientras la pantalla esté apagada o en otra app. Para guardar el celular, usa el modo bolsillo.', true);
      return;
    }
    pedirBloqueo();
    buscarEnTodo = true;
    repetirSiguiente = true;
    avance = null; // el tiempo con la pantalla apagada no cuenta como estar detenido
    reiniciarGps();
  };
  document.addEventListener('visibilitychange', alCambiarVisibilidad);
  pedirBloqueo();

  // Modo bolsillo: pantalla negra y bloqueada al tacto, pero encendida, para que el GPS y la voz sigan
  // funcionando con el celular guardado. Para salir se mantiene presionado 2 segundos.
  let capaBolsillo = null;
  function activarBolsillo() {
    if (capaBolsillo) return;
    const barra = el('span', { class: 'bolsillo-progreso' });
    capaBolsillo = el(
      'div',
      { class: 'bolsillo', role: 'button', 'aria-label': 'Modo bolsillo activo. Mantén presionado dos segundos para salir.' },
      el('p', {}, 'Modo bolsillo · la guía sigue por voz'),
      el('p', {}, 'Mantén presionado 2 segundos para salir'),
      barra,
    );
    let temporizador = null;
    const soltar = () => {
      clearTimeout(temporizador);
      barra.classList.remove('llenando');
    };
    capaBolsillo.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      barra.classList.add('llenando');
      temporizador = setTimeout(salirBolsillo, MANTENER_PARA_SALIR);
    });
    for (const evento of ['pointerup', 'pointercancel', 'pointerleave']) capaBolsillo.addEventListener(evento, soltar);
    capaBolsillo.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.append(capaBolsillo);
    document.documentElement.requestFullscreen?.().catch(() => {});
    pedirBloqueo().then(() => {
      hablar(
        bloqueo
          ? 'Modo bolsillo activado. Guarda el celular sin apagar la pantalla; te seguiré guiando por voz.'
          : 'Modo bolsillo activado, pero este navegador no puede mantener la pantalla encendida. Desactiva el bloqueo automático del celular.',
        true,
      );
    });
  }
  function salirBolsillo() {
    capaBolsillo?.remove();
    capaBolsillo = null;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (!terminado && posicionActual) {
      repetirSiguiente = true;
      actualizar(posicionActual.lat, posicionActual.lon);
    }
  }

  let detener = () => {};
  let reiniciarGps = () => {};

  // GPS nativo con un servicio en primer plano: Android muestra una notificación fija y sigue entregando
  // la ubicación con la pantalla apagada o el celular en el bolsillo. Si no se puede iniciar, devuelve
  // false y el viaje sigue con el GPS de la web.
  function iniciarGpsNativo() {
    try {
      const idNativo = seguirNativo(
        'BackgroundGeolocation',
        'addWatcher',
        {
          backgroundTitle: 'Voy Tranqui · viaje en curso',
          backgroundMessage: 'Te sigo guiando por voz aunque apagues la pantalla.',
          requestPermissions: true,
          stale: false,
          distanceFilter: 5,
        },
        (posicion, error) => {
          if (terminado) return;
          if (error) {
            if (error.code === 'NOT_AUTHORIZED') {
              instruccion.textContent = 'Activa el permiso de ubicación de Voy Tranqui para usar el modo viaje.';
              if (window.confirm('Voy Tranqui necesita tu ubicación para guiarte. ¿Abrir los ajustes ahora?')) {
                llamarNativo('BackgroundGeolocation', 'openSettings').catch(() => {});
              }
            } else {
              instruccion.textContent = `No puedo obtener tu ubicación (${error.message || error.code || 'GPS'}).`;
            }
            return;
          }
          if (posicion) actualizar(posicion.latitude, posicion.longitude);
        },
      );
      instruccion.textContent = 'Buscando tu ubicación…';
      detener = () => llamarNativo('BackgroundGeolocation', 'removeWatcher', { id: idNativo }).catch(() => {});
      return true;
    } catch (error) {
      console.warn('GPS nativo:', error);
      return false;
    }
  }
  if (ensayo) {
    let s = 0;
    const id = setInterval(() => {
      s = Math.min(total, s + PASO_ENSAYO);
      const i = Math.max(0, acumulado.findIndex((a) => a >= s) - 1);
      const t = (s - acumulado[i]) / (acumulado[i + 1] - acumulado[i] || 1);
      const [la, lo] = [ruta.geometria[i], ruta.geometria[i + 1] ?? ruta.geometria[i]];
      actualizar(la[0] + t * (lo[0] - la[0]), la[1] + t * (lo[1] - la[1]));
    }, 1000);
    detener = () => clearInterval(id);
  } else if (nativo && iniciarGpsNativo()) {
    // GPS nativo iniciado (ver iniciarGpsNativo).
  } else {
    let id = null;
    // Algunos navegadores no reanudan el seguimiento del GPS tras congelar la página: se vuelve a pedir.
    reiniciarGps = () => {
      if (id !== null) navigator.geolocation.clearWatch(id);
      id = navigator.geolocation.watchPosition(
        (p) => actualizar(p.coords.latitude, p.coords.longitude),
        (e) => {
          instruccion.textContent = e.code === 1 ? 'Activa el permiso de ubicación para usar el modo viaje.' : 'No puedo obtener tu ubicación.';
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
      );
    };
    reiniciarGps();
    detener = () => navigator.geolocation.clearWatch(id);
  }

  hablar(
    practica
      ? `${ensayo ? 'Ensayo de la' : 'Iniciando la'} práctica de nivel ${practica.nivel}. Vuelves al punto de partida.`
      : ensayo
        ? 'Ensayo de la ruta.'
        : 'Iniciando viaje. Maneja con calma.',
    true,
  );
  // Por ejemplo, encender las luces de la bici si ya oscurece (lo decide app.js).
  if (avisoInicial) hablar(avisoInicial);

  // Apaga GPS, voz y bloqueo de pantalla; la barra sigue visible (por ejemplo, para la opinión).
  function detenerSeguimiento(cancelar) {
    terminado = true;
    // Pase lo que pase al apagar el GPS o la voz, la barra del viaje se puede cerrar.
    for (const paso of [
      () => detener(),
      () => document.removeEventListener('visibilitychange', alCambiarVisibilidad),
      () => clearInterval(relojAtasco),
      () => capaBolsillo && salirBolsillo(),
      () => bloqueo?.release?.().catch(() => {}),
      () => cancelar && callar(),
      () => llamarAuto('terminar'),
      () => escuchaAuto && llamarNativo('VoyTranquiAuto', 'removeListener', { eventName: 'terminar', callbackId: escuchaAuto }).catch(() => {}),
    ]) {
      try {
        paso();
      } catch (error) {
        console.warn('Al terminar el viaje:', error);
      }
    }
  }

  function cerrar() {
    marcador.remove();
    mapa.off('dragstart', alMoverConElDedo);
    if (puedeGirar) mapa.setBearing(0); // fuera del viaje, el norte vuelve arriba
    caja.hidden = true;
    caja.classList.remove('viaje-opinion');
    try {
      alTerminar?.();
    } catch (error) {
      console.warn('Al cerrar el viaje:', error);
    }
  }

  // opinar: solo el botón "Terminar"; si ya recorriste algo, pregunta qué tal estuvo antes de cerrar.
  function terminar(cancelar, opinar = false) {
    if (terminado) return cerrar();
    detenerSeguimiento(cancelar);
    if (opinar && !ensayo && alOpinar && recorrido > 500) mostrarOpinion(false);
    else cerrar();
  }
}
