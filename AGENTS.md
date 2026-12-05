# Guía para agentes (Codex, Claude Code y otros)

Este archivo es el contexto compartido del proyecto. Lo leen Codex (AGENTS.md) y Claude Code (vía CLAUDE.md).
Si tomas una decisión de diseño que el código no explica por sí solo, agrégala aquí en el mismo commit.

## Qué es

**Voy Tranqui** (antes "Ruta Tranquila"): app que busca rutas por calles tranquilas en Lima para quien está
aprendiendo a manejar (auto, moto eléctrica) o va en bici/monopatín. Producción web: https://ruta-tranquila.vercel.app

- Marca comercial elegida por el usuario el 2026-11-03: **Voy Tranqui** (lema: "Maneja con confianza por Lima").
  El repo y el dominio de Vercel siguen con el nombre viejo; la web todavía muestra "Ruta Tranquila".
- App Android en `android-app/` (Capacitor, id `pe.voytranqui.app`): carga la web de Vercel y agrega GPS y voz
  nativos para guiar con la pantalla apagada. Ver `android-app/README.md`.
- Android Auto (pantalla del carro): todo lo averiguado, decidido y pendiente está en `docs/android-auto.md`.

## Comandos

- `npm start`: servidor local en http://localhost:3000 (necesita `.env`, ver `.env.example`).
- `npm test`: pruebas con `node --test`. Deben pasar antes de cada push.
- `npm run datos`: vuelve a descargar las vías de OSM a `data/vias-principales-lima.json`.

## Forma de trabajo

- Antes de implementar, analizar y presentar opciones, plan y ejemplos. Esperar el acuerdo del usuario y luego ejecutar el alcance aprobado.

## Reglas del proyecto

- **Sin dependencias.** Node >= 22.9 puro en el servidor; en el navegador solo Leaflet y el plugin `leaflet-rotate` por CDN. No agregar paquetes npm sin acordarlo.
- **Todo en español:** código, comentarios, textos de la interfaz y mensajes de commit.
- **Publicar = `git push` a `main`.** Vercel está conectado al repo (proyecto `ruta-tranquila`) y publica cada push en ~30 s. No hace falta el CLI de Vercel. Las keys (`ORS_API_KEY`, `TOMTOM_API_KEY`) están en las variables del proyecto en Vercel y en `.env` local; nunca en el repo.
- **Dos máquinas y dos agentes:** haz `git pull` antes de empezar y commits pequeños, para no pisar trabajo ajeno.

## Decisiones ya tomadas (no revertir sin hablarlo)

- OpenRouteService en `api.heigit.org/openrouteservice/v2` (el dominio viejo quedó obsoleto). `custom_model` no está disponible en la API pública.
- Rutas tranquilas con `avoid_polygons` sobre avenidas (`server/zonas.js`); se clasifica la ruta con el archivo local de OSM (`server/analisis.js`) porque el `waytype` de ORS no distingue lo suficiente.
- `cycling-regular` no se usa para auto: en Lima terminaba en la Vía Expresa. Para bici sí.
- Geocoding con TomTom primero (Pelias de ORS ubicaba mal los números).
- Tráfico TomTom: se mide en todas las rutas elegidas o en ninguna. El modo viaje no consulta TomTom por su cuenta; solo los recálculos (desvío o atasco) pasan por `/api/rutas`.
- Licencia y costo de TomTom (revisado el 2026-11-06; el usuario exige que todo sea gratis y piensa comercializar).
  Según el FAQ oficial, el plan gratis permite uso comercial ("Yes — even as part of the free evaluation"), con atribución. No encontré una prohibición sobre usar sus datos durante el viaje; la nota anterior ("no permite la guía en tiempo real") venía de un artículo de 2018 sobre su kit de navegación. No se pudo leer el texto completo de las condiciones: confirmarlo antes de cobrar.
  La página de precios actual da cupos gratis mensuales por API: Traffic Incidents 2.500, Places Suggest 10.000, Routing 20.000 y Reverse Geocoding 20.000. Algunas cuentas antiguas tendrían 2.500 al día en total; el plan de la key no aparece en las respuestas, se ve en el panel de TomTom.
  Sin tarjeta ni saldo prepagado, al pasarse del cupo TomTom responde 429 y no cobra. **No agregar tarjeta ni "Pay As You Grow" sin acuerdo.** `test/limite-gratis.test.js` comprueba que con 429 la app sigue (búsqueda por ORS, rutas sin esquivar ni medir tráfico).
  Consumo estimado: unas 30 llamadas por persona al día (3 búsquedas). Con el plan mensual alcanza para unas 25 personas al día; las sugerencias son lo primero que se agota.
- No usar Google Routes API (términos 19.2). Google Maps solo mediante enlaces (Maps URLs).
- Bici: `bonoCiclovia` en `config/tranquilidad.js`. Se ajusta el **origen** a una ciclovía solo si se sale por una avenida (`server/snap-ciclovia.js`); el **destino** nunca, porque producía rodeos largos.
- App Android: Capacitor y no Flutter ni Kotlin, para no reescribir la app; carga la web remota para que cada push
  llegue sin reinstalar. GitHub Actions arma y firma el APK (`.github/workflows/apk.yml`); la llave nunca va al repo.
  Excepción acordada (2026-12-04): la pantalla de Android Auto es un módulo nativo en **Java** (`auto/`), porque
  Android Auto solo acepta apps con `androidx.car.app`. La guía la sigue calculando la web; Java solo la muestra.
  Fase 2 (elegida por el usuario el 2026-12-05): el fondo del carro es un mapa de **OpenFreeMap** (gratis, sin key ni
  límite de uso, atribución obligatoria) dibujado con **MapLibre** (`org.maplibre.gl:android-sdk-opengl`, BSD-2), solo en
  la app Android. Si no carga, vuelve al dibujo de la fase 1. Detalle en `docs/android-auto.md`.
- Código web que corre dentro de la app: la web se carga remota y **no incluye `@capacitor/core`**, así que no existe
  `Capacitor.registerPlugin`; los plugins se llaman con `Capacitor.nativePromise(plugin, método, opciones)` y
  `Capacitor.nativeCallback(...)`. El WebView de Android **no tiene `speechSynthesis`**: nunca usarlo como global
  sin `window.`. Todo cambio en `public/viaje.js` debe probarse en web y en app (ver `test/viaje.test.js`).
- Modo viaje (`public/viaje.js`): la guía es por voz porque el novato no va con el celular en la mano. Un navegador no recibe GPS con la pantalla apagada; por eso hay modo bolsillo (pantalla negra encendida con Wake Lock), retomar al volver y "Seguir con Google Maps". La solución completa en segundo plano requeriría una app nativa.

- Tiempo total: incluye la caminata inicial a la ciclovía. Se conserva la duración del recorrido y se entrega `duracionTotalSegundos` por separado; la caminata sigue siendo una estimación en línea recta, no una ruta peatonal.
- Semáforos: solo se reduce la penalización si todas las calzadas detectadas en el cruce tienen una señal OSM en esa misma vía, a no más de 35 m. Sin coincidencia significa información desconocida. Se comparan las alternativas existentes; no se fuerza el paso por una señal.
- Giros: se usan maniobras ORS, no curvas geométricas. Se toleran 2 giros ponderados por km (mínimo 4 por viaje), con peso adicional para giros cerrados, vueltas en U y maniobras separadas por menos de 80 m. El descuento máximo es 12 puntos; ajustes en `config/tranquilidad.js`.
- Distancia común (2026-11-04): entre candidatas del mismo viaje, cruces (por cada 5 km) y giros tolerados (2 por km) se miden con la distancia de la candidata **más corta** (`analisis.distanciaReferencia`), no con la propia. Antes un rodeo largo "diluía" sus cruces y ganaba giros gratis: Magdalena → Larcomar recomendaba 12,8 km con 15 cruces y 32 giros frente a 6,3 km por el malecón con 2 cruces. La práctica sigue con su propia distancia.
- Tiempo máximo de principiante: 1,6 × la más rápida + 10 min (antes 2,5).
- Alternativas (corregido el 2026-11-06 tras un 504 en producción): con miles de zonas a evitar, las alternativas de ORS tardaban 15 a más de 80 s en viajes largos (La Paz 2551 → Parque Kennedy).
  Ahora solo se piden en viajes de hasta 7 km en línea recta, en paralelo con la ruta sola y con plazo propio de 12 s; si no llegan, se sigue sin ellas. Práctica y `/api/tramo` no las usan.
- Plazo de búsqueda: todos los pedidos a ORS comparten 32 s (`PLAZO_BUSQUEDA`), así la búsqueda termina antes de los 60 s de Vercel, tráfico de TomTom incluido.
  Si una variante tarda o falla la red, se descarta y se sigue con las demás; solo cortan la búsqueda la key ausente o inválida y el límite de ORS. La interfaz explica en simple un 502, 503 o 504.
- Bici, ajuste del origen (opción A del usuario, 2026-11-06): nunca a la Ciclovía Costa Verde ni a una ciclovía cuya caminata cruce una vía rápida a nivel (puentes y túneles sí). Si la más cercana no sirve, se prueba la siguiente. Desde Av. La Paz 2551 saltaba a la Costa Verde (290 m, al pie del acantilado) y la ruta a Parque Kennedy daba 23,6 km; ahora da 12,3 km.
- Atascos durante el viaje, sin costo (opción B, 2026-11-06). La opción A (consultar TomTom cada 3 min) se descartó porque gasta el cupo mensual de atascos con pocos usuarios.
  Detección (`revisarAtasco` en `public/viaje.js`): si sobre la ruta se avanza menos de 60 m en 2 minutos (3 junto a un cruce crítico), se llama `alDesviarse`; la búsqueda nueva ya esquiva los atascos conocidos. Si la ruta nueva es la misma (`mismaRuta`), lo dice y sigue igual.
  Límites: máximo 2 veces por viaje y una cada 5 minutos. No se activa llegando (menos de 300 m), en el ensayo ni con la pantalla apagada en la web, y al volver a encenderla se reinicia la medición. Los atascos de una zona se guardan 3 minutos en el servidor para gastar menos cupo.
- Esquivar el tráfico (2026-11-06, pedido del usuario: "no meterse donde haya tráfico"). Solo si se sale "ahora" y hay key de TomTom.
  Funcionamiento: un pedido a TomTom Traffic Incidents (`incidentesDeLaZona`, plazo 4 s; si falla se sigue sin esto), sobre el rectángulo del trayecto más 1,5 km. Atascos moderados o fuertes (iconCategory 6, magnitud ≥2) y vías cerradas (8) se vuelven rectángulos de 6 m a cada lado del trazo (`zonasDeIncidentes`), que van a `avoid_polygons` en todas las variantes, rápida incluida. En bici solo los cierres.
  Excepciones: los incidentes a menos de 150 m de la salida o la llegada no se esquivan; se avisan. Si con las zonas no queda ninguna ruta, se busca otra vez sin ellas.
  Interfaz: una sola línea en los avisos ("Tu ruta rodea 1 atasco y 2 calles cerradas de este momento."), contando solo los que están cerca del trayecto. Por decisión del usuario, el mapa no dibuja los atascos.
  Medido un viernes a las 11 p. m. en Lima moderna: 33 atascos y 84 vías cerradas en un pedido de 1,9 s.
- Sin ruta tranquila: si la mejor queda bajo 40, la tarjeta dice "La menos difícil" y un aviso lo explica; si es por el tráfico de ahora (sin él llegaría a 40), el aviso lo dice así.
- Moto eléctrica por avenidas rápidas: el usuario va a 40 km/h por la Costanera, por la derecha y junto a otras motos eléctricas, y no quiere que se excluya. No se usa `maxspeed` para quitar vías. El scooter sigue junto con la bici.

- Puntaje: el bono de ciclovía solo completa hasta 100 la base redondeada del recorrido, antes de restar cruces, tráfico y giros. El desglose muestra el bono aplicado, no el teórico; así los riesgos no desaparecen al saturar en 100.
- Calibración: `npm run calibrar` compara casos sintéticos de referencia y comprueba su orden esperado. No representan trayectos reales ni validación de seguridad en campo; para ajustar pesos con Lima se necesitan recorridos revisados por el usuario.

- Dirección confirmada por el usuario: Jirón Manuel Candamo 820, Lince = lat -12.0816676, lon -77.0280865. TomTom devolvía un punto 1,64 km al oeste aunque lo etiquetaba como exacto. La corrección vive en `server/ubicaciones-confirmadas.js`, aplica a búsqueda y sugerencias y no se extiende a otros números ni distritos.
- Enlaces de Google Maps: se acepta un punto explícito del lugar (`!3d...!4d...`, `query` o `q` con coordenadas); `@lat,lon` solo es el centro de cámara y no se usa como destino. Los enlaces cortos se expanden con redirecciones manuales solo a hosts de Google Maps permitidos. No se consulta Google Routes.

## Infraestructura ciclista y revisión de Magdalena

- Descarga: geometrías independientes (highway=cycleway y sendas designadas) y cycleway, cycleway:left/right/both sobre calles. track = separada; lane = carril; shared_lane/share_busway = compartida con vehículos. separate remite a otra geometría: no duplicarla. bicycle=yes no prueba protección.
- Interpretación en server/infraestructura-bici.js y conversión en scripts/lib/convertir-osm.js. Campos: o = id OSM, b = infraestructura y sentido, c = clase de la calzada. x=1 marca objetos añadidos solo para la capa ciclista: no entran al índice de avenidas ni generan cruces.
- Mapa: incluye conexiones cortas antes excluidas por ramal y distingue separada, carril, compartida con autos y con peatones. Los carriles etiquetados sobre calles se representan sobre el eje: no se inventa una geometría lateral.
- Solo bici usa esa infraestructura al clasificar rutas; se cotejan cercanía, paralelismo y sentido. Carriles y sendas tienen pesos propios (0,8 y 0,65), sin bono protegido. Compartir con autos conserva el riesgo vial original. El snap inicial sigue limitado a geometrías independientes separadas; nunca al eje de una avenida con carril lateral.
- Corredor confirmado: Avenida Parque Gonzales Prada (24306502, 24306643), Jirón Inclan (24306573), Jirón Miguel Grau (284892467 y otros) tienen cycleway:left=track. oneway:bicycle=yes prevalece sobre el lado izquierdo al determinar sentido. No extender la etiqueta a todas las cuadras por compartir nombre.
- La réplica global entregó base 2026-07-28: no sustituye la red vial existente de 2026-11-04 UTC. scripts/lib/fusionar-vias.js conserva avenidas y semáforos recientes y añade infraestructura. El corredor se contrastó con la API OSM el 2026-11-03 (hora de Lima). Metadatos separados: datosOsm, datosInfraBici, revisionCorredor. No afirmar que toda la información ciclista es de noviembre.
- Originales: referencias/osm-lima-original.json.gz y referencias/osm-corredor-magdalena.json.gz. Reproceso sin red: npm run datos -- --desde referencias/osm-lima-original.json.gz. Auditoría: npm run revisar:ciclovias → data/revision-ciclovias-magdalena.json (objetos, no kilómetros ni circuitos completos).
- Prueba real Juan de Aliaga 457 → La Paz 2551, bici: ORS entrega una alternativa por González Prada e Inclán; se reconoce 35% de ciclovías en ella. No se fuerza su elección: sigue comparándose dificultad, cruces y tiempo. Las etiquetas no garantizan continuidad física de toda la red.
- Fuentes: https://wiki.openstreetmap.org/wiki/Key:cycleway ; https://wiki.openstreetmap.org/wiki/Key:cycleway:right ; https://wiki.openstreetmap.org/wiki/Tag:highway%3Dcycleway ; https://wiki.openstreetmap.org/wiki/Overpass_API ; https://wiki.openstreetmap.org/wiki/API_v0.6 .

## Búsqueda de lugares por nombre

- Desde y Hasta usan TomTom Fuzzy Search (/search/2/search), que combina direcciones y puntos de interés. El endpoint /geocode no encontraba Plaza San Miguel por nombre. Se conservan las ubicaciones confirmadas y enlaces de Maps antes de consultar al proveedor, y ORS como respaldo.
- Se consultan 12 resultados limitados a Lima/Callao; se devuelven hasta 6 sugerencias o 5 resultados finales. Nombre completo coincidente primero, luego el centro comercial equivalente y nombres principales que incluyen las palabras consultadas; se conserva el orden del proveedor en empates. No se fija Plaza San Miguel a mano. Las palabras del distrito del resultado no cuentan como parte del nombre: se compara con la consulta completa y sin el distrito, y vale la mejor. "Larcomar Miraflores" daba un hospedaje "...Larcomar Miraflores" a 500 m; "Plaza San Miguel" sigue funcionando.
- Sugerencias: nombre, dirección y distrito. La etiqueta del punto conserva nombre y dirección al seleccionarlo. Los POI no se marcan como puerta exacta; las direcciones Point Address mantienen su indicador previo.
- Pruebas reales: Plaza San Miguel aparece primero; Hospital Rebagliati se encuentra por nombre; Juan de Aliaga 457 y Manuel Candamo 820 siguen funcionando. Pruebas simuladas cubren orden, límites, duplicados, respaldo y direcciones numeradas.
- Fuente: https://docs.tomtom.com/search-api/documentation/search-service/fuzzy-search .

## Funciones para el usuario (2026-11-04)

- Nombre visible: Voy Tranqui (título, encabezado, manifest). Política en `public/privacidad.html`: si cambia qué datos se usan, actualizarla.
- Datos del usuario solo en su equipo (`public/almacen.js`, prefijo `voytranqui:`): favoritos, opiniones, puntos a evitar (máx. 20), progreso de práctica, batería. Botón "Borrar mis datos de este equipo".
- Puntos a evitar: se envían en `/api/rutas` y `/api/practica` como `evitar`; el servidor los convierte en cuadrados de ~80 m (`zonasDePuntos`), omite los que están a menos de 150 m de la salida o llegada y no los guarda.
- Inseguridad (2026-11-04): no hay datos públicos de delitos por calle en Lima (SIDPOL quedó reservado por la PNP en
  agosto de 2025; lo publicado es por distrito, en PDF). No usar datos filtrados ni marcar distritos enteros. Se usa la
  experiencia propia: botón ⊘ del mapa o "¿Te sentiste inseguro…?" en la opinión → punto a evitar con `motivo`
  (`inseguro` | `dificil`), solo local; al servidor van solo las coordenadas. Medido el mismo día: solo 1,7 % de las
  calles de Lima (6,7 % en Lima moderna) tiene `lit` en OSM, así que la iluminación no sirve todavía para elegir rutas.
- Street View: enlace "Ver cómo es" en cada punto crítico (Maps URLs `map_action=pano`, rumbo de la ruta). Solo se abre si se toca.
- Recálculo automático: si sales de la ruta más de 8 s, `viaje.js` llama `alDesviarse` (una vez cada 45 s) y reemplaza la ruta sin cortar la guía (`cargarRuta`). Si falla, vuelve al aviso de estacionarse.
- Batería (`public/bateria.js`): ORS con `elevation: true`; 100 m de subida ≈ 1,5 km; margen de 20 %. Es una estimación y la interfaz lo dice.
- Batería, después de llegar: "Me quedo ahí", "Vuelvo al inicio" (mismo camino, sube lo que bajó) o "Sigo a otro lugar" (punto C).
  La pregunta aparece solo al escribir los km. El tramo B → C sale de `/api/tramo` (`tramoSiguiente`): **un** pedido ORS sin
  avenidas grandes (bici: sin avenidas), pedido en paralelo con `/api/rutas`; solo sirve para la cuenta, la guía termina en B.
  La tarjeta dice qué tramo no alcanza (`soloIda`) y dibuja una pila con un tramo por color y la reserva rayada.
- Opinión al llegar o al terminar tras 500 m: valoración y puntos difíciles. Avisar por WhatsApp con `wa.me` (lo envía la persona).
- Modo práctica (`practicar` en `server/planificador.js`): ORS `round_trip`, 4 circuitos por nivel con semillas propias del nivel (nivel×1000 + semilla), se elige con `valorar` del nivel. El resumen dice lo que trae el circuito real; en barrios rodeados de avenidas no siempre se puede cumplir el nivel. 3 prácticas sin "estresante" desbloquean el siguiente.
- Límite: el plan gratuito de ORS admite ~40 rutas por minuto; cada búsqueda usa 3-4 y cada práctica 4.
- Errores en producción: `window.onerror` → `/api/errores` → `console.error('[error-interfaz]')` (Vercel → Logs; en Hobby se guardan poco tiempo). Sin ubicaciones.

- Tiempos (`ajustarDuracion` en `server/planificador.js`): auto = ORS `driving-car`; moto eléctrica = mismo perfil pero ningún paso a más de 40,5 km/h (90 % de 45); bici o monopatín = ORS `cycling-regular` (~18 km/h medido) × 18/15. Decisión del usuario: no agregar selectores de velocidad para no recargar la pantalla.
- Ritmo personal: al llegar sin recálculo ni pausas >2 min (viaje >1 km), `viaje.js` envía tiempo real vs. estimado; `app.js` guarda la relación con el cálculo base (últimas 5 por vehículo, descarta <0,4 o >3) y desde 2 viajes manda `ajusteRitmo` (mediana, 0,7–2) a `/api/rutas` y `/api/practica`. Con tráfico TomTom se multiplica; la moto eléctrica nunca baja de su propio tope.
- Mapa: la red ciclista es fondo (colores apagados, 2 px, una línea en la leyenda) y la ruta elegida lleva borde oscuro (#1f2937). La red se oculta durante el viaje o ensayo y vuelve al terminar.

## Funciones por tipo de usuario (2026-11-04)

- Elegidas por el usuario tras recorrer cada tipo de usuario: tarjeta resumida, dónde estacionar al llegar (auto y bici), mapa oscuro de noche (general) y aviso de luces en bici. Moto eléctrica ya quedaba cubierta con batería y lugares a evitar.
  Pendientes no elegidas: auto mecánico y subidas, gibas (`traffic_calming`), cuestas fuertes como puntos críticos y superficie (`surface`) para ruedas pequeñas.
- Análisis del 2026-11-04 (La Paz 2551 ↔ Juan de Aliaga 457, Juan de Aliaga → Candamo 820, Juan de Aliaga → Larcomar).
  Bici elige bien: el malecón a Larcomar (67 % ciclovía, 0 cruces grandes) supera al corredor Javier Prado–Salaverry–Dos de Mayo–Arequipa–Larco que usaba el usuario (18 cruces, 6 grandes).
  A Candamo en auto no hay ruta tranquila: hay que cruzar Salaverry, Arenales, Arequipa, Petit Thouars e Iquitos.
- Tarjeta: arriba solo tiempo, batería, ritmo, puntaje, barra y una línea `resumenCriticos` (cruces, tramos, tráfico, caminata). Porcentajes, explicación, puntos críticos y pasos van en "Ver detalle". El aviso de vías rápidas sigue visible.
- Estacionamientos: `data/estacionamientos-lima.json`, de `npm run datos:estacionamientos`; original en `referencias/osm-estacionamientos-original.json.gz`.
  Datos de la réplica OSM del 2026-07-28: 2842 lugares, de ellos 838 de autos, 88 de bicis y 7 de motos en Lima moderna. Muy pocos tienen nombre.
  Se descartan `access` private, no, permit y delivery. `customers` se muestra como "solo para clientes".
  Radio: 400 m en auto y moto; 300 m en bici, que solo usa `bicycle_parking`. La moto usa `motorcycle_parking` y los de autos sin `motorcycle=no`. Se dan hasta 3, ordenados por distancia.
  Van en `/api/rutas` como `estacionamientos`. La interfaz los pone después de la ruta recomendada; si no hay, no se muestra nada. La voz de llegada dice el más cercano (`avisoLlegada`).
- Llegada por avenida (`llegadaPorAvenida` en `server/planificador.js`): si la mayor parte de los últimos 40 m va por una avenida mediana, grande o vía rápida, la tarjeta avisa que no se detenga en la pista. No aplica a bici, que ya recibe el "camina empujando la bici", ni a práctica.
- De noche (`public/noche.js`): altura del sol en Lima con una fórmula astronómica simple, sin servicios externos.
  Mapa oscuro si el sol está bajo −0,83°. La clase `.noche` en `<html>` invierte solo las imágenes del mapa con un filtro CSS y oscurece controles, leyenda y barra del viaje; el resto de la página no cambia. Se revisa cada minuto.
  `?noche=1` o `?noche=0` fuerza el modo para revisarlo.
  Luces de bici si el sol está bajo 4° (unos 15 min antes de la puesta): `avisoInicial` en `iniciarViaje`; no se dice en el ensayo.

## Versión 2 (pendiente, en una rama aparte; no empezar sin acuerdo)

- Pasar los mapas de los tiles de OpenStreetMap (su política no admite uso intensivo) a un proveedor con plan gratuito antes de lanzar.
- Mejorar la búsqueda (15-40 s): mostrar la primera ruta apenas esté y guardar búsquedas repetidas.
- Errores: un registro persistente (los logs de Vercel Hobby duran poco).

## Ideas abiertas

- Publicar en Play Store (USD 25) cuando se quiera comercializar: misma llave de firma y mismo id.

## Origen mediante ubicación actual (2026-11-04)

- Botón visible Mi ubicación actual junto a Desde; el de práctica reutiliza el mismo controlador en public/app.js. Solo solicita ubicación al tocarlo, coloca A, muestra precisión y deja el punto arrastrable; pasa el foco a Hasta fuera de práctica. No hace geocodificación inversa ni guarda la lectura como favorito.
- public/ubicacion.js hace una lectura reciente con alta precisión en web (HTTPS/localhost, maximumAge=0, plazo 15 s). En Android usa el puente existente BackgroundGeolocation de primer plano, sin backgroundMessage, y retira el watcher al obtener respuesta, fallar o vencer el plazo. No modifica la guía de public/viaje.js ni agrega dependencias.
- Durante la lectura ambos botones quedan desactivados. Cambiar o arrastrar el origen invalida una respuesta pendiente; un fallo conserva el origen anterior. Si la precisión supera 100 m se pide revisar A. La caché PWA incluye el módulo nuevo.
- test/ubicacion.test.js prueba web, permisos, tiempo agotado, limpieza nativa y controlador de interfaz con GPS simulado. La prueba física de GPS/permisos en un teléfono sigue siendo necesaria antes de afirmar validación en hardware.

## Android Auto y mapa del viaje (2026-12-03)

- El usuario usa una pantalla de Android Auto inalámbrica. Voy Tranqui no aparece allí: Android Auto solo muestra apps hechas con la librería de autos (`androidx.car.app`). La vía elegida para ahora es "Seguir con Google Maps", que sí sale en Android Auto. El 2026-12-04 el usuario pidió además la pantalla propia: ver la sección siguiente.
- Puntos de paso (`metrosDePaso` en `public/enlaces.js`, el mismo código para web y servidor): Google Maps solo recibe el destino y los puntos de paso, y entre uno y otro elige su propio camino. Antes iban 3 al 25/50/75 % y Maps se salía de la ruta (por ejemplo, a la Costa Verde). Ahora van a media cuadra (60 m) después de cada giro, bifurcación u óvalo. Si sobran, se quita el que deja menos hueco; pesan doble las bifurcaciones, los óvalos y salir de una avenida a una calle. Un tramo de más de 1,5 km sin puntos se parte al medio. Se omiten los primeros 100 m y los últimos 150 m.
- Cuántos puntos: según la documentación de Maps URLs, 3 en el navegador del celular y 9 en la app de Maps. El enlace del modo viaje usa 9 en Android (`maxPuntosDePaso`, que lee el user agent; desde la app Capacitor abre la app de Maps) y 3 en otros equipos. El de la tarjeta usa 3, porque el servidor no sabe dónde se abrirá. Pendiente de probar en el carro: Maps trata cada punto como una parada y podría anunciarlas o pedir "Continuar".
- `armarPasos` entrega además `tipo` (maniobra de ORS) y `porAvenida` (más de la mitad del paso va por avenida o vía rápida).
- Mapa del viaje (pedido del usuario: "a veces el punto no se ve" y "no se centra en el sentido del viaje"): la posición es una flecha que apunta según la dirección de la ruta (`rumboEnRuta`, mirando 25 m adelante; fuera de la ruta, según el avance del GPS). El mapa la sigue y la deja en la parte que la barra del viaje no tapa, un 25 % hacia atrás del sentido de avance para ver más camino por delante. Si se arrastra el mapa deja de seguirla y aparece "Centrar", que vuelve a seguirla (zoom 17 si estaba más lejos). Al seguirte, el mapa gira para que tu calle quede hacia arriba (`setBearing(360 − rumbo)`, solo si cambia más de 2°) y la flecha queda apuntando arriba; al terminar el viaje vuelve al norte arriba.
- Giro del mapa (pedido del usuario, 2026-12-03): plugin `leaflet-rotate` 0.6.2 por CDN, con versión e `integrity` fijados en `public/index.html`. El mapa se crea con `rotate: true`, sin brújula ni giro con dos dedos (`rotateControl`, `touchRotate` y `shiftKeyRotate` en false). El plugin gira el mapa `bearing` grados en sentido horario. Los íconos (A, B, avisos) no giran. Si el plugin no carga, `viaje.js` sigue con el norte arriba (`puedeGirar`).
  **Licencia GPL-3.0:** se le explicó al usuario que choca con comercializar la app (puede obligar a publicar el código con la misma licencia) y aun así eligió el plugin frente a un giro propio sin librerías. Revisarlo antes de cobrar o publicar en Play Store; la alternativa sin librerías era girar con CSS solo en el modo viaje.
- Puntos de paso comprobados con el mapa de vías (2026-12-03, tras un viaje real del usuario: Juan de Aliaga 457 → Parque Kennedy en moto eléctrica, ruta "más rápida"). Un relleno quedó en Pérez Araníbar a 22 m de la Bajada San Martín; Maps lo pegó a la rampa y bajó a la Costa Verde en vez de seguir por Ejército. Otros puntos caían dentro de óvalos (Federico Villarreal, Plaza Centroamérica, Óvalo de Miraflores).
  Ahora `candidatosDePasos` da para cada giro un lugar ideal y una ventana, en un óvalo después de la salida, y rellenos posibles cada 250 m. `server/puntos-paso.js` corre cada candidato dentro de su ventana, cada 15 m, hasta un lugar sin otra vía principal a menos de 40 m (ni vía rápida a menos de 60 m); la calle propia no cuenta, comparando nombres sin tildes. Si no hay lugar limpio, el candidato se descarta. La ruta entrega `puntosDePaso` ([{ m, peso, giro, lat, lon }]); `elegirPuntosDePaso` elige en el servidor (tarjeta, 3) y en el celular (viaje, 9 en Android). Solo parte tramos de más de 1,5 km, con el relleno más cercano al medio y a más de 300 m de otro punto.
  Límite: el mapa de vías solo tiene avenidas, así que no se detectan cruces entre calles tranquilas (bajo riesgo). En avenidas de doble calzada el punto queda sobre la calzada correcta, pero la otra está a 8-20 m.

## Voy Tranqui en Android Auto, fase 1 (2026-12-04)

- Detalle completo, cómo instalar, cómo probar y pendientes: `docs/android-auto.md`. Mantenerlo al día.
- Aceptado por el usuario: cuenta gratuita y uso personal; se instala fuera de Play Store. "Fuentes desconocidas" no basta:
  Android Auto solo acepta apps de `androidx.car.app` que el celular registra como instaladas desde Play. Cada APK nuevo se
  instala con UnknownAuto (código abierto, sin Shizuku en el Samsung del usuario), no tocándolo. Pasos en `docs/android-auto.md`.
- La web (`public/viaje.js`) manda al plugin `VoyTranquiAuto` `iniciar` (al empezar y en cada recálculo), `actualizar` (cada lectura del GPS, datos de `datosParaAuto`) y `terminar`. "Terminar" en el carro llega a la web como evento `terminar`. Con un APK sin el plugin, el primer pedido falla y no se reintenta.
- Java solo muestra: `EstadoViaje` guarda lo último, `PantallaViaje` arma la plantilla de navegación y `DibujoRuta` dibuja la ruta con tu calle hacia arriba, sin mapa de calles.
- `HostValidator.ALLOW_ALL_HOSTS_VALIDATOR` solo sirve para uso personal: cambiarlo antes de Play Store.
- No se puede compilar en la laptop (SDK viejo, JDK 8/15): compila GitHub Actions y los errores de Gradle salen como anotaciones.
