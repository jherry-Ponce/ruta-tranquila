# Voy Tranqui en el carro (Android Auto)

Bitácora de todo lo averiguado, decidido y hecho para usar Voy Tranqui con la pantalla del carro.
Última actualización: 2026-12-04. Si cambias algo de esto, actualiza este archivo en el mismo commit.

Contenido:

1. [La pantalla del carro: qué se puede y qué no](#1-la-pantalla-del-carro-qué-se-puede-y-qué-no)
2. [Seguir con Google Maps sin salirse de la ruta](#2-seguir-con-google-maps-sin-salirse-de-la-ruta)
3. [Mapa del viaje en el celular: flecha, Centrar y giro](#3-mapa-del-viaje-en-el-celular-flecha-centrar-y-giro)
4. [Voy Tranqui como app de Android Auto](#4-voy-tranqui-como-app-de-android-auto)
5. [Cómo instalar y probar](#5-cómo-instalar-y-probar)
6. [Pendientes y riesgos](#6-pendientes-y-riesgos)
7. [Historial](#7-historial)

---

## 1. La pantalla del carro: qué se puede y qué no

**Equipo del usuario:** una pantalla "CarPlay / Android Auto" comprada en Temu, con Android Auto
**inalámbrico**. El celular se conecta por Bluetooth y luego al WiFi que crea la pantalla. El cable USB
de la pantalla va a la laptop **solo para darle energía**: por ahí no pasa nada.

Lo que se comprobó:

- **Android Auto solo muestra apps hechas para autos.** Son apps de navegación, música, mensajes,
  etc. hechas con la librería oficial de Google (`androidx.car.app`) o con las de audio y mensajes.
  Una web, una PWA o una app normal (Brave, la app de Voy Tranqui hasta la versión de esta fase) no
  aparecen.
- **Brave/YouTube:** Brave solo aparece como reproductor de audio, con pausa y siguiente, porque
  publica una sesión de medios. No hay forma de que muestre la lista de canciones ni el video: Android
  Auto no permite video ni navegadores mientras se maneja, y no depende de nosotros.
- **La pantalla no tiene modo espejo** (proyectar la pantalla del celular). Solo hace Android Auto.
- **No es posible conectarse a la pantalla desde la laptop** (ni USB, ni WiFi, ni Bluetooth). La
  pantalla no expone nada. El modo desarrollador del celular tampoco da acceso a ella.
- **Dictar en WhatsApp ("habla y no te escucha"):** Android Auto usa el micrófono de la pantalla o del
  carro, no el del celular. Si la pantalla no tiene buen micrófono o no lo entrega, el dictado falla. No
  se resolvió; es del equipo, no de Voy Tranqui.

Conclusión de ese día (2026-12-03): para el carro se usa **"Seguir con Google Maps"** (Maps sí sale en
Android Auto), cuidando que Maps no cambie la ruta (sección 2). Luego el usuario pidió (2026-12-04) que
Voy Tranqui aparezca **por sí misma** en Android Auto (sección 4).

## 2. Seguir con Google Maps sin salirse de la ruta

**Problema:** al pasar la ruta a Google Maps, Maps elige su propio camino entre un punto de paso y otro.
Viaje real del usuario (moto eléctrica, Juan de Aliaga 457 → Parque Kennedy): Maps bajó a la **Costa
Verde** en vez de seguir por la **Av. Ejército**. La moto eléctrica no puede ir por la Costa Verde. El
problema era cómo se le pasaba la ruta a Maps, no la ruta de Voy Tranqui.

**Causas encontradas:**

1. Antes se mandaban 3 puntos fijos, al 25, 50 y 75 % de la ruta: entre ellos Maps hacía lo que quería.
2. Un punto quedó en Pérez Araníbar a 22 m de la **Bajada San Martín**: Maps lo "pegó" a la rampa y
   bajó por ella.
3. Otros puntos caían **dentro de óvalos** (Federico Villarreal, Plaza Centroamérica, Óvalo de
   Miraflores), donde Maps puede entrar y salir por donde quiera.

**Solución** (commits `ae5cdcf` y `e7cde3a`):

- Los puntos van **a media cuadra (60 m) después de cada giro**, bifurcación u óvalo. En un óvalo, el
  punto va después de la salida, no adentro (`candidatosDePasos` en `public/enlaces.js`).
- **Lugar limpio:** `server/puntos-paso.js` mueve cada punto, de 15 en 15 m dentro de una ventana,
  hasta que no haya otra vía principal a menos de 40 m ni una vía rápida a menos de 60 m. La calle de
  la propia ruta no cuenta: se comparan nombres sin tildes. Si no hay lugar limpio, el punto se descarta.
- **Cuántos:** Maps acepta 3 puntos en el navegador del celular y 9 en la app de Maps. El modo viaje usa
  9 en Android (abre la app de Maps) y 3 en otros equipos. El enlace de la tarjeta usa 3, porque el
  servidor no sabe dónde se abrirá.
- **Cuáles:** si sobran, se quita el que deja menos hueco. Pesan doble las bifurcaciones, los óvalos y
  salir de una avenida a una calle. Un tramo de más de 1,5 km sin puntos se parte con el relleno más
  cercano al medio. Se omiten los primeros 100 m y los últimos 150 m (`elegirPuntosDePaso`).
- La ruta trae `puntosDePaso` ([{ m, peso, giro, lat, lon }]) desde `/api/rutas`. Comprobado en
  producción.

**Límite:** el mapa de vías local solo tiene avenidas. No se detectan cruces entre calles tranquilas
(bajo riesgo). En avenidas de doble calzada el punto queda en la calzada correcta, pero la otra está a
8-20 m.

**Pendiente de probar en el carro:** Maps trata cada punto como una parada; podría anunciarlas o pedir
"Continuar". **Para usarlo, busca la ruta de nuevo** (las rutas guardadas antes no traen los puntos
nuevos).

## 3. Mapa del viaje en el celular: flecha, Centrar y giro

Pedido del usuario: "a veces el punto no se ve" y "no se centra en el sentido del viaje".

- **Flecha:** tu posición es una flecha que apunta según la dirección de la ruta (`rumboEnRuta`, mira
  25 m adelante). Fuera de la ruta, apunta según tu avance real.
- **El mapa te sigue:** te deja en la parte que la barra del viaje no tapa, un 25 % hacia atrás, para
  ver más camino por delante.
- **Centrar:** si arrastras el mapa, deja de seguirte y aparece el botón "Centrar", como en Google Maps.
  Al tocarlo vuelve a seguirte (zoom 17 si estaba más lejos).
- **Giro con la calle:** el mapa gira para que tu calle quede hacia arriba. Usa el plugin
  `leaflet-rotate` 0.6.2 por CDN (versión e `integrity` fijados en `public/index.html`), sin brújula ni
  giro con dos dedos. Al terminar el viaje vuelve el norte arriba. Si el plugin no carga, sigue con el
  norte arriba.
- ⚠️ **Licencia GPL-3.0 del plugin:** se le explicó al usuario que puede obligar a publicar el código
  con la misma licencia si se comercializa. Lo aceptó para uso personal por ahora. **Revisarlo antes de
  cobrar o publicar en Play Store.** La alternativa sin librerías es girar con CSS solo en el modo
  viaje.

## 4. Voy Tranqui como app de Android Auto

### Por qué nativo

Android Auto solo muestra apps hechas con `androidx.car.app`, la librería oficial de Google con
licencia Apache 2.0, gratis. La app sigue siendo Capacitor (carga la web de Vercel). Se le agregó un
**módulo nativo en Java** solo para la pantalla del carro. No se reescribe la app ni se cambia a Kotlin
o Flutter.

Requisitos que se aceptaron (2026-12-04): la cuenta de Google del usuario es gratuita y la app es para
**uso personal**. Se instala fuera de Play Store y Android Auto se pone en modo "Fuentes desconocidas"
(sección 5).

### Fases

| Fase | Qué muestra el carro | Estado |
|---|---|---|
| **1** | La próxima indicación (la misma que dice la voz) con su flecha y la distancia, el tiempo y los km que faltan, y de fondo **el dibujo de la ruta** con tu flecha y tu calle hacia arriba, **sin mapa de calles**. El viaje se elige y se inicia en el celular. Botón "Terminar" en el carro. | Hecha (código), falta probar en el carro |
| **2** | Mapa de calles de fondo (OpenFreeMap con MapLibre), con la ruta encima, inclinado como en los navegadores y con tu calle hacia arriba. De noche, mapa oscuro. | Hecha (código), falta probar en el carro |
| 3 | Elegir destino desde el carro (favoritos, recientes) y publicar en Play Store: anfitriones permitidos, revisión de Google, licencia del plugin del mapa. | Pendiente |

### Cómo funciona la fase 1

La guía la sigue calculando la web en el celular (`public/viaje.js`, el mismo modo viaje de siempre, con
voz y GPS nativos). El carro solo **muestra** lo último que dijo:

```
public/viaje.js (WebView)
   │  Capacitor.nativePromise('VoyTranquiAuto', 'iniciar' | 'actualizar' | 'terminar', datos)
   ▼
PluginAuto.java ──► EstadoViaje.java (lo último que dijo la web)
                          │ avisa a
                          ▼
             PantallaViaje.java (plantilla de navegación de Android Auto)
             DibujoRuta.java    (fondo: la ruta dibujada con Canvas)
```

- `iniciar` { destino, ensayo, geometria: [[lat, lon], …] }: al empezar el viaje y en cada recálculo.
- `actualizar`: con cada lectura del GPS. Lleva instrucción, tipo de maniobra ORS, metros a la maniobra,
  metros y segundos que faltan, posición, rumbo y metros recorridos (`datosParaAuto` en
  `public/viaje.js`). Fuera de la ruta manda "Te saliste de la ruta" o "Buscando otra ruta
  tranquila…"; al final, "Llegando a tu destino".
- `terminar`: al llegar o al cerrar el viaje.
- **"Terminar" en el carro**, o cuando otra app de navegación toma el control: el plugin avisa a la web
  con el evento `terminar` (`Capacitor.nativeCallback(... 'addListener' ...)`), y la web cierra el viaje
  como con su propio botón.
- **APK viejo sin el plugin:** el primer pedido falla y la web deja de intentarlo; todo lo demás sigue
  igual. Probado con un puente simulado (solo `nativePromise` y `nativeCallback`, como en la app real).

Archivos (`android-app/android/app/src/main/`):

| Archivo | Para qué |
|---|---|
| `java/pe/voytranqui/app/auto/ServicioAuto.java` | Servicio que Android Auto abre. Crea la sesión y la pantalla. |
| `java/pe/voytranqui/app/auto/PantallaViaje.java` | Plantilla de navegación: indicación, flecha, distancia, llegada estimada, botón "Terminar". Avisa a Android Auto cuándo empieza y termina la navegación. |
| `java/pe/voytranqui/app/auto/DibujoRuta.java` | Fondo: ruta recorrida en gris, lo que falta en verde, destino en rojo y flecha azul. Se ven 350 m por delante, con tu sentido hacia arriba. |
| `java/pe/voytranqui/app/auto/EstadoViaje.java` | Estado compartido entre el plugin y la pantalla. |
| `java/pe/voytranqui/app/auto/PluginAuto.java` | Plugin de Capacitor `VoyTranquiAuto`. |
| `java/pe/voytranqui/app/MainActivity.java` | Registra el plugin (`registerPlugin`, antes de `super.onCreate`). |
| `res/drawable/auto_*.xml` | Íconos de maniobra: derecho, derecha, izquierda, vuelta en U, óvalo, llegada. |
| `res/xml/automotive_app_desc.xml` | Declara que usa plantillas de Android Auto. |
| `AndroidManifest.xml` | Servicio con categoría `NAVIGATION`, permisos `NAVIGATION_TEMPLATES` y `ACCESS_SURFACE`. |
| `app/build.gradle`, `variables.gradle` | Dependencia `androidx.car.app:app:1.4.0`. |

Maniobras ORS → Android Auto: 0 izquierda, 1 derecha, 2/3 cerrada, 4/5 leve, 6 derecho, 7 entrar al
óvalo, 8 salir del óvalo (antihorario, porque en Perú se maneja por la derecha), 9 vuelta en U, 10
llegada, 11 salida, 12/13 mantente a la izquierda/derecha.

### Límites conocidos de la fase 1

- **Sin mapa de calles**: solo la línea de la ruta. Resuelto en la fase 2 (abajo); el dibujo de la fase 1 queda como
  respaldo.
- **La voz** sale del celular (texto a voz de Android). Con Android Auto debería oírse por los
  parlantes del carro, pero no está probado.
- **El viaje se inicia en el celular.** Sin viaje activo, el carro muestra "Elige tu ruta en el celular".
- **La app debe estar abierta en el celular** (puede estar con la pantalla apagada: el GPS nativo sigue
  con su notificación fija). Si Android cierra la app, el carro deja de actualizarse.
- **`HostValidator.ALLOW_ALL_HOSTS_VALIDATOR`** en `ServicioAuto.java`: acepta cualquier anfitrión. Sirve
  para uso personal. **Antes de Play Store hay que cambiarlo** por la lista de anfitriones de Google.
- No se puede compilar en la laptop: el SDK de Android es viejo y el JDK es 8/15. Compila GitHub
  Actions; si falla, los errores salen como anotaciones del paso "Compilar APK".

### Fase 2: mapa de calles (2026-12-05)

Elegida por el usuario entre tres opciones (B: dibujar calles propias desde OSM; C: imágenes de mapa, descartada porque
al girar el mapa los nombres quedan de costado y los proveedores gratis tienen cupos o no admiten este uso).

- **Mapas:** OpenFreeMap (https://openfreemap.org). Según su repositorio, el servicio público no tiene límite de vistas
  ni de pedidos, ni registro, keys o cookies. Pide la atribución "OpenFreeMap © OpenMapTiles Data from OpenStreetMap"
  fuera de su cliente web; va abajo a la derecha de la pantalla del carro. Estilos: `liberty` de día y `dark` de noche
  (según `CarContext.isDarkMode()`). Servicio "tal cual", sin garantías: si se cae, se ve el respaldo.
- **Librería:** MapLibre Native `org.maplibre.gl:android-sdk-opengl:13.8.0` (BSD-2), en `variables.gradle` y
  `app/build.gradle`. Se usa la variante OpenGL porque la `android-sdk` 13.x exige Vulkan. Solo se empaquetan
  `arm64-v8a` y `armeabi-v7a`, comprimidas (`useLegacyPackaging`); el APK crece unos 10 MB.
- **Cómo se dibuja** (`auto/MapaAuto.java`): Android Auto da una superficie; se crea una pantalla virtual
  (`VirtualDisplay`) sobre ella y una `Presentation` con un `MapView`, como en la guía "Draw maps" de Google.
  - La ruta va en tres capas GeoJSON (recorrido gris, lo que falta en verde con borde, destino rojo), debajo de los
    nombres de las calles.
  - Tu flecha es una vista encima del mapa, fija en el mismo punto que en la fase 1 (centro de la zona libre, al 72 %
    de su alto).
  - La cámara pone ese punto en tu posición con márgenes (`padding`), zoom 17, inclinación 45° y rumbo = tu sentido,
    y se mueve suave en 0,9 s entre lecturas del GPS.
  - Sin viaje: Lima (zoom 11) o tu última posición, con el norte arriba.
- **Respaldo:** si MapLibre no se puede crear o el mapa no carga (`onDidFailLoadingMap`, por ejemplo sin internet),
  se libera la pantalla virtual y se vuelve a `DibujoRuta` hasta que se cierre la app en el carro.
- **Datos móviles:** el mapa se descarga mientras manejas, con la caché propia de MapLibre.
- Compilado en la laptop con `javac` (JDK 15) contra las librerías reales antes de subirlo; el APK lo arma GitHub.

## 5. Cómo instalar y probar

### Instalar la app nueva

1. Cuando GitHub termine de compilar (unos minutos después del push a `main`), abre desde el celular
   la página **Releases** del repositorio y descarga el último `voy-tranqui-1.0.N.apk`.
2. Ábrelo e instálalo encima de la app actual: no se pierde nada, porque se firma siempre con la misma
   llave.

### Permitir la app en Android Auto (una sola vez)

Android Auto oculta las apps que no vienen de Play Store hasta que lo permites:

1. En el celular abre **Ajustes → Dispositivos conectados → Preferencias de conexión → Android Auto**
   (o busca "Android Auto" en Ajustes).
2. Baja hasta **Versión** y tócala unas 10 veces, hasta que pregunte si quieres activar la
   configuración para desarrolladores. Acepta.
3. Menú ⋮ (arriba a la derecha) → **Configuración para desarrolladores** → activa **Fuentes
   desconocidas**.
4. Desconecta y vuelve a conectar el celular a la pantalla. En el menú de apps del carro debería
   aparecer **Voy Tranqui** (si no, en Android Auto → "Personalizar el selector" puede estar oculta).

### Si no aparece: Android Auto pide que venga de Play Store (2026-12-05)

Resultado de la primera prueba: con el APK 1.0.5 instalado y "Fuentes desconocidas" activo, Voy Tranqui
**no aparece** en "Personalizar selector" ni en el carro.

- El APK está bien armado (revisado con `aapt2`). Tiene el servicio exportado con la acción
  `androidx.car.app.CarAppService` y la categoría `NAVIGATION`, los permisos `NAVIGATION_TEMPLATES` y
  `ACCESS_SURFACE`, `com.google.android.gms.car.application` → `automotive_app_desc` y
  `minCarApiLevel` 1.
- La causa: según el README de UnknownAuto y varios foros, Android Auto **solo muestra una app
  hecha con `androidx.car.app` si Android la registra como instalada desde Google Play**. "Fuentes
  desconocidas" solo sirve para apps de música, mensajes y otras categorías viejas. Esa marca de
  instalador solo se pone al instalar. No hay documento oficial de Google que lo diga.
- **Confirmado por cable el 2026-12-05** (Galaxy S25 Ultra SM-S938B, Android 17, Android Auto
  18.1.664444). El Bloqueador automático de Samsung impide la depuración USB: hay que apagarlo.
  - `adb shell dumpsys activity service com.google.android.projection.gearhead`, sección
    `CarProjectionValidator`, muestra `unknownSourcesEnabled=true` y aun así
    `pkg=pe.voytranqui.app error=PACKAGE_FAILED_ALL_CHECKS`.
  - En `adb logcat`, al conectar:
    `Finsky: PlayGearheadService pe.voytranqui.app, app owners empty` y luego
    `CAR.VALIDATOR: Package DENIED; failed all other checks [pe.voytranqui.app]`. Android Auto le
    pregunta a Play Store si conoce la app, y Play no la tiene.
- **Probado y no basta:** `adb install -r -i com.android.vending voy.apk` (conserva los datos). Deja
  `installerPackageName=com.android.vending`, pero `initiatingPackageName=com.android.shell`, y Android
  Auto la sigue rechazando aun después de forzar su cierre. El README de UnknownAuto ya lo advertía para
  Android 11 y posteriores. La app quedó instalada así; no afecta su uso.

Opciones:

| Opción | Costo | Cómo | Contras |
|---|---|---|---|
| A. UnknownAuto + Shizuku | Gratis | Apps de código abierto (UnknownAuto, MIT) que instalan el APK con la marca de Play usando la depuración inalámbrica del propio celular, sin PC ni root (Android 11+). | Programa de terceros con permisos de depuración. Hay que volver a activar Shizuku tras reiniciar. Cada APK nuevo debe instalarse por UnknownAuto, no tocándolo. |
| B. Prueba interna de Google Play | USD 25 una vez | Cuenta de desarrollador y pista de "prueba interna": se instala desde Play y se actualiza solo. | Pago. Es lo mismo que haría falta para publicar (fase 3). |
| C. Quedarse con "Seguir con Google Maps" | Gratis | Ya funciona en el carro. | No se ve la guía propia de Voy Tranqui. |

Fuentes: https://github.com/GitMag/UnknownAuto ;
https://www.androidauthority.com/sideload-apps-on-android-auto-3681820/ .

### Solución que funcionó: UnknownAuto sin Shizuku (2026-12-05)

Elegida por el usuario (opción A). En el Galaxy S25 Ultra con Android 17 **no hizo falta Shizuku**.

- **Cómo marca la instalación:** UnknownAuto abre el instalador del sistema con el extra
  `INSTALLER_PACKAGE_NAME=com.android.vending`. Así el instalador del sistema figura como quien inició
  la instalación y Play como instalador, que es lo que Android Auto pide
  (`androidAutoAccepts` en su `InstallActivity.java`).
  - En Android 15 y posteriores normalmente lo abre el usuario `shell` (vía Shizuku o ADB).
  - En este Samsung, abrirlo desde `shell` (`adb shell am start … InstallStart … --es
    android.intent.extra.INSTALLER_PACKAGE_NAME com.android.vending`) falla:
    `InstallRepository: The given installer package name com.android.vending is invalid. Remove it.`
    Además, el instalador no puede leer un URI de MediaStore (`has no access to content://media/…`).
  - Abierto por la propia app UnknownAuto (su camino sin Shizuku, con su `ApkProvider`), sí conserva
    la marca.
- **Revisión antes de instalarla:** UnknownAuto 1.6 (66 KB, MIT,
  https://github.com/GitMag/UnknownAuto/releases/tag/v1.6, sha256 `9690ad70…19bd`). Se leyó su código
  y se cotejó el APK con `aapt2` y `dexdump`: mismos permisos y componentes, y solo código suyo y de la
  API de Shizuku. Las únicas direcciones web son las descargas de Shizuku, Ko-fi y el enlace de Play.

Pasos por cable, con la depuración USB activa (en Samsung hay que apagar el **Bloqueador automático**):

```sh
adb install UnknownAuto-1.6.apk
adb shell appops set com.mag.unknownauto REQUEST_INSTALL_PACKAGES allow
adb shell mkdir -p /sdcard/Android/data/com.mag.unknownauto/files
adb push voy-tranqui-1.0.N.apk /sdcard/Android/data/com.mag.unknownauto/files/pending.apk
adb shell am start -n com.mag.unknownauto/.InstallActivity --es apk /sdcard/Android/data/com.mag.unknownauto/files/pending.apk
# En el celular: "Install Voy Tranqui for Android Auto" → "Actualizar".
```

Sin cable también se puede: abrir UnknownAuto → "Load APK or XAPK…" → elegir el APK descargado →
instalar → "Actualizar".

Comprobación:
- `adb shell dumpsys package pe.voytranqui.app` debe mostrar
  `installerPackageName=com.android.vending` e `initiatingPackageName=com.google.android.packageinstaller`.
- Tras `adb shell am force-stop com.google.android.projection.gearhead`, la sección
  `CarProjectionValidator` del `dumpsys` de Android Auto debe tener `pe.voytranqui.app` en
  `projectedPackages` y no en `denied packages`. Resultado del 2026-12-05: aceptada (1.0.5).
  Play sigue diciendo `app owners empty`; no importa.

**Cada APK nuevo de Voy Tranqui hay que instalarlo así**, por UnknownAuto. Si se instala tocándolo,
pierde la marca y Android Auto la vuelve a ocultar. La web se actualiza sola, así que esto solo hace
falta cuando cambia el código nativo.

### Prueba en casa (sin manejar)

1. Conecta el celular a la pantalla con el carro detenido.
2. Abre Voy Tranqui en el celular, busca una ruta y toca **"Ensayar recorrido"**: la ruta avanza sola. Buscar la ruta no basta: el carro solo la muestra cuando inicias el viaje ("Iniciar viaje con voz" o "Ensayar recorrido").
3. En la pantalla del carro abre Voy Tranqui. Debe verse la indicación, la flecha, la distancia y el
   dibujo de la ruta girando.
4. Toca **Terminar** en el carro: el viaje debe cerrarse también en el celular.

Qué revisar y anotar aquí: si aparece la app, si se ve el dibujo, si la voz sale por los parlantes del
carro, si la llegada estimada es razonable y si algo se congela.

## 6. Pendientes y riesgos

- [ ] Probar la fase 1 en el carro (sección 5) y anotar el resultado aquí. 2026-12-05: Android Auto ya
      acepta la app tras instalarla con UnknownAuto (sección 5); falta verla en la pantalla y ensayar.
- [ ] Volver a activar el Bloqueador automático de Samsung después de usar el cable.
- [ ] Probar "Seguir con Google Maps" con los puntos nuevos en el viaje a Parque Kennedy: que siga por
      Ejército y ver cómo anuncia Maps los puntos de paso.
- [ ] Fase 2: probar el mapa en el carro (de día y de noche, y sin datos para ver el respaldo).
- [ ] Fase 3: destino desde el carro y Play Store.
- [ ] Antes de Play Store o de cobrar: cambiar `HostValidator`, revisar la licencia GPL de
      `leaflet-rotate`, revisar las condiciones de TomTom y pagar la cuenta de desarrollador (USD 25).

## 7. Historial

| Fecha | Commit | Qué |
|---|---|---|
| 2026-12-03 | `ae5cdcf` | Seguir con Google Maps con puntos tras cada giro; flecha y "Centrar" en el mapa del viaje. |
| 2026-12-03 | `0b4a361` | El mapa del viaje gira con tu calle (`leaflet-rotate`, GPL aceptada). |
| 2026-12-03 | `e7cde3a` | Puntos de paso lejos de rampas y óvalos: Maps ya no baja a la Costa Verde. |
| 2026-12-04 | `a92d2ba` | Fase 1 de Android Auto: guía y dibujo de la ruta en la pantalla del carro. |
| 2026-12-05 | `32ab07b` | Primera prueba: la app no aparece; Android Auto exige instalación desde Play. |
| 2026-12-05 | `4de803c` | Confirmado por cable con el registro de Android Auto; cambiar solo el instalador no basta. |
| 2026-12-05 | `ba784ad` | Instalada con UnknownAuto (sin Shizuku): Android Auto ya acepta la app. |
| 2026-12-05 | (este) | Fase 2: mapa de calles de OpenFreeMap con MapLibre en la pantalla del carro. |
