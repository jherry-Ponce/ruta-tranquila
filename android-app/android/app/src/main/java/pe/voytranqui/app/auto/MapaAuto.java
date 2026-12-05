package pe.voytranqui.app.auto;

import android.app.Presentation;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.Surface;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.car.app.CarContext;
import androidx.car.app.SurfaceCallback;
import androidx.car.app.SurfaceContainer;

import org.maplibre.android.MapLibre;
import org.maplibre.android.camera.CameraPosition;
import org.maplibre.android.camera.CameraUpdateFactory;
import org.maplibre.android.geometry.LatLng;
import org.maplibre.android.maps.MapLibreMap;
import org.maplibre.android.maps.MapLibreMapOptions;
import org.maplibre.android.maps.MapView;
import org.maplibre.android.maps.Style;
import org.maplibre.android.style.layers.CircleLayer;
import org.maplibre.android.style.layers.Layer;
import org.maplibre.android.style.layers.LineLayer;
import org.maplibre.android.style.layers.Property;
import org.maplibre.android.style.layers.SymbolLayer;
import org.maplibre.android.style.sources.GeoJsonSource;

import static org.maplibre.android.style.layers.PropertyFactory.circleColor;
import static org.maplibre.android.style.layers.PropertyFactory.circleRadius;
import static org.maplibre.android.style.layers.PropertyFactory.circleStrokeColor;
import static org.maplibre.android.style.layers.PropertyFactory.circleStrokeWidth;
import static org.maplibre.android.style.layers.PropertyFactory.lineCap;
import static org.maplibre.android.style.layers.PropertyFactory.lineColor;
import static org.maplibre.android.style.layers.PropertyFactory.lineJoin;
import static org.maplibre.android.style.layers.PropertyFactory.lineWidth;

/**
 * Fondo de la pantalla del carro, fase 2: mapa de calles de OpenFreeMap (gratis, sin key ni límite de uso)
 * dibujado con MapLibre, con la ruta encima y tu flecha. El mapa gira para que tu calle quede hacia arriba.
 *
 * Android Auto entrega una superficie (Surface). MapLibre necesita una vista, así que se dibuja en una
 * pantalla virtual (VirtualDisplay + Presentation) que escribe en esa superficie, como indica la guía de
 * Google "Draw maps". Si MapLibre no carga (sin internet, error del mapa), se vuelve al dibujo de la fase 1
 * (DibujoRuta: solo la línea de la ruta sobre fondo oscuro).
 */
class MapaAuto implements SurfaceCallback {

    private static final String ETIQUETA = "VoyTranquiMapa";
    private static final String ESTILO_DIA = "https://tiles.openfreemap.org/styles/liberty";
    private static final String ESTILO_NOCHE = "https://tiles.openfreemap.org/styles/dark";
    // OpenFreeMap pide esta atribución fuera de su cliente web (https://openfreemap.org).
    private static final String ATRIBUCION = "OpenFreeMap © OpenMapTiles Datos de OpenStreetMap";
    private static final LatLng LIMA = new LatLng(-12.08, -77.03);
    private static final double ZOOM_VIAJE = 17;
    private static final double INCLINACION = 45;
    private static final int MOVIMIENTO_MS = 900; // el GPS llega más o menos cada segundo
    private static final String VACIO = "{\"type\":\"FeatureCollection\",\"features\":[]}";

    private final CarContext contexto;
    private final DibujoRuta respaldo = new DibujoRuta();
    private final Handler principal = new Handler(Looper.getMainLooper());
    private boolean usarRespaldo;

    private SurfaceContainer contenedor;
    private Rect visible;
    private VirtualDisplay pantalla;
    private Presentation presentacion;
    private MapView vista;
    private MapLibreMap mapa;
    private Style estilo;
    private String estiloPedido;
    private Flecha flecha;
    private boolean camaraEnViaje;
    private boolean camaraPuesta;
    private boolean rutaVacia;

    MapaAuto(@NonNull CarContext contexto) {
        this.contexto = contexto;
    }

    @Override
    public void onSurfaceAvailable(@NonNull SurfaceContainer contenedor) {
        this.contenedor = contenedor;
        if (usarRespaldo) {
            respaldo.onSurfaceAvailable(contenedor);
            return;
        }
        destruirMapa();
        try {
            crearMapa(contenedor);
        } catch (Throwable t) {
            Log.w(ETIQUETA, "No se pudo crear el mapa; se usa el dibujo sin calles", t);
            pasarARespaldo();
        }
    }

    @Override
    public void onVisibleAreaChanged(@NonNull Rect visible) {
        this.visible = visible;
        if (usarRespaldo) respaldo.onVisibleAreaChanged(visible);
        else actualizar();
    }

    @Override
    public void onStableAreaChanged(@NonNull Rect estable) {
        if (visible == null) visible = estable;
        if (usarRespaldo) respaldo.onStableAreaChanged(estable);
        else actualizar();
    }

    @Override
    public void onSurfaceDestroyed(@NonNull SurfaceContainer contenedor) {
        destruirMapa();
        respaldo.onSurfaceDestroyed(contenedor);
        this.contenedor = null;
    }

    /** Lo llama la pantalla cada vez que cambia el viaje (nueva ruta, nueva posición, fin). */
    void actualizar() {
        if (usarRespaldo) {
            respaldo.dibujar();
            return;
        }
        if (mapa == null) return;
        ponerEstilo();
        EstadoViaje e = EstadoViaje.get();
        Rect zona = zona();
        float cx = zona.exactCenterX();
        float cy = zona.top + zona.height() * 0.72f; // como en DibujoRuta: más camino por delante
        if (flecha != null) flecha.colocar(e.activo, cx, cy, Math.max(18f, zona.height() / 16f));
        if (estilo != null) dibujarRuta(e);
        moverCamara(e, zona, cy);
    }

    private void crearMapa(SurfaceContainer c) {
        Surface surface = c.getSurface();
        if (surface == null || c.getWidth() <= 0 || c.getHeight() <= 0) return;
        MapLibre.getInstance(contexto.getApplicationContext());
        DisplayManager pantallas = contexto.getSystemService(DisplayManager.class);
        pantalla = pantallas.createVirtualDisplay(ETIQUETA, c.getWidth(), c.getHeight(), c.getDpi(), surface,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY);
        presentacion = new Presentation(contexto, pantalla.getDisplay());
        Context ctx = presentacion.getContext();

        MapLibreMapOptions opciones = MapLibreMapOptions.createFromAttributes(ctx)
            .logoEnabled(false)
            .attributionEnabled(false)
            .compassEnabled(false);
        vista = new MapView(ctx, opciones);
        flecha = new Flecha(ctx);
        TextView atribucion = new TextView(ctx);
        atribucion.setText(ATRIBUCION);
        atribucion.setTextSize(9);
        atribucion.setTextColor(Color.rgb(0x33, 0x33, 0x33));
        atribucion.setBackgroundColor(Color.argb(0xb0, 0xff, 0xff, 0xff));
        atribucion.setPadding(6, 2, 6, 2);

        FrameLayout raiz = new FrameLayout(ctx);
        raiz.addView(vista, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        raiz.addView(flecha, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        raiz.addView(atribucion, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END));
        presentacion.setContentView(raiz);

        vista.addOnDidFailLoadingMapListener(mensaje -> {
            Log.w(ETIQUETA, "El mapa no cargó: " + mensaje);
            principal.post(this::pasarARespaldo);
        });
        vista.onCreate(null);
        presentacion.show();
        vista.onStart();
        vista.onResume();
        vista.getMapAsync(m -> {
            mapa = m;
            m.getUiSettings().setAllGesturesEnabled(false);
            actualizar();
        });
    }

    /** Estilo de día o de noche, según lo que diga el carro. Al cambiar de estilo hay que volver a poner la ruta. */
    private void ponerEstilo() {
        String uri = contexto.isDarkMode() ? ESTILO_NOCHE : ESTILO_DIA;
        if (uri.equals(estiloPedido)) return;
        estiloPedido = uri;
        estilo = null;
        mapa.setStyle(new Style.Builder().fromUri(uri), s -> {
            if (!uri.equals(estiloPedido)) return;
            agregarCapas(s);
            estilo = s;
            rutaVacia = false;
            actualizar();
        });
    }

    private void agregarCapas(Style s) {
        s.addSource(new GeoJsonSource("vt-recorrido", VACIO));
        s.addSource(new GeoJsonSource("vt-falta", VACIO));
        s.addSource(new GeoJsonSource("vt-destino", VACIO));
        Layer[] capas = {
            new LineLayer("vt-recorrido", "vt-recorrido").withProperties(
                lineColor("#6b7280"), lineWidth(7f), lineCap(Property.LINE_CAP_ROUND), lineJoin(Property.LINE_JOIN_ROUND)),
            new LineLayer("vt-falta-borde", "vt-falta").withProperties(
                lineColor("#0b3d22"), lineWidth(12f), lineCap(Property.LINE_CAP_ROUND), lineJoin(Property.LINE_JOIN_ROUND)),
            new LineLayer("vt-falta", "vt-falta").withProperties(
                lineColor("#22c55e"), lineWidth(8f), lineCap(Property.LINE_CAP_ROUND), lineJoin(Property.LINE_JOIN_ROUND)),
            new CircleLayer("vt-destino", "vt-destino").withProperties(
                circleColor("#dc2626"), circleRadius(9f), circleStrokeColor("#ffffff"), circleStrokeWidth(3f)),
        };
        // La ruta va debajo de los nombres de las calles, como en los mapas de navegación.
        String debajoDe = null;
        for (Layer capa : s.getLayers()) {
            if (capa instanceof SymbolLayer) {
                debajoDe = capa.getId();
                break;
            }
        }
        for (Layer capa : capas) {
            if (debajoDe != null) s.addLayerBelow(capa, debajoDe);
            else s.addLayer(capa);
        }
    }

    private void dibujarRuta(EstadoViaje e) {
        GeoJsonSource recorrido = estilo.getSourceAs("vt-recorrido");
        GeoJsonSource falta = estilo.getSourceAs("vt-falta");
        GeoJsonSource destino = estilo.getSourceAs("vt-destino");
        if (recorrido == null || falta == null || destino == null) return;
        double[][] g = e.geometria;
        if (!e.activo || g.length < 2) {
            if (!rutaVacia) {
                recorrido.setGeoJson(VACIO);
                falta.setGeoJson(VACIO);
                destino.setGeoJson(VACIO);
                rutaVacia = true;
            }
            return;
        }
        rutaVacia = false;
        // Punto de corte: el primero que todavía no se recorrió. Tu posición une los dos tramos.
        double[] acumulado = e.acumulado;
        int corte = 0;
        while (corte < g.length && corte < acumulado.length && acumulado[corte] < e.recorrido) corte++;
        double[] aqui = e.conPosicion ? new double[]{e.lat, e.lon} : null;

        StringBuilder hecho = linea();
        for (int i = 0; i < corte; i++) punto(hecho, g[i]);
        if (aqui != null && corte > 0) punto(hecho, aqui);
        StringBuilder resto = linea();
        if (aqui != null && corte < g.length) punto(resto, aqui);
        for (int i = Math.max(0, corte - (aqui == null ? 1 : 0)); i < g.length; i++) punto(resto, g[i]);

        recorrido.setGeoJson(cerrar(hecho));
        falta.setGeoJson(cerrar(resto));
        double[] fin = g[g.length - 1];
        destino.setGeoJson("{\"type\":\"Feature\",\"properties\":{},\"geometry\":{\"type\":\"Point\",\"coordinates\":["
            + fin[1] + "," + fin[0] + "]}}");
    }

    private static StringBuilder linea() {
        return new StringBuilder("{\"type\":\"Feature\",\"properties\":{},\"geometry\":{\"type\":\"LineString\",\"coordinates\":[");
    }

    private static void punto(StringBuilder s, double[] latLon) {
        if (s.charAt(s.length() - 1) != '[') s.append(',');
        s.append('[').append(latLon[1]).append(',').append(latLon[0]).append(']');
    }

    private static String cerrar(StringBuilder s) {
        // Una línea necesita al menos 2 puntos; si no los tiene, no se dibuja nada.
        int puntos = 0;
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) == '[') puntos++;
        if (puntos < 3) return VACIO; // el primer '[' es el de "coordinates"
        return s.append("]}}").toString();
    }

    private void moverCamara(EstadoViaje e, Rect zona, float cy) {
        int ancho = contenedor != null ? contenedor.getWidth() : zona.right;
        int alto = contenedor != null ? contenedor.getHeight() : zona.bottom;
        double[][] g = e.geometria;
        if (!e.activo || g.length < 2) {
            if (camaraEnViaje || !camaraPuesta) {
                LatLng centro = e.conPosicion ? new LatLng(e.lat, e.lon) : LIMA;
                mapa.moveCamera(CameraUpdateFactory.newCameraPosition(new CameraPosition.Builder()
                    .target(centro).zoom(e.conPosicion ? 15 : 11).bearing(0).tilt(0)
                    .padding(zona.left, zona.top, ancho - zona.right, alto - zona.bottom).build()));
            }
            camaraEnViaje = false;
            camaraPuesta = true;
            return;
        }
        double lat = e.conPosicion ? e.lat : g[0][0];
        double lon = e.conPosicion ? e.lon : g[0][1];
        // El centro del área con márgenes cae en (centro de la zona, cy): ahí está tu flecha.
        double abajo = alto - zona.bottom;
        double arriba = Math.max(0, 2 * cy - zona.bottom);
        CameraPosition posicion = new CameraPosition.Builder()
            .target(new LatLng(lat, lon))
            .zoom(ZOOM_VIAJE)
            .bearing(e.rumbo)
            .tilt(INCLINACION)
            .padding(zona.left, arriba, ancho - zona.right, abajo)
            .build();
        if (camaraEnViaje) mapa.easeCamera(CameraUpdateFactory.newCameraPosition(posicion), MOVIMIENTO_MS);
        else mapa.moveCamera(CameraUpdateFactory.newCameraPosition(posicion));
        camaraEnViaje = true;
        camaraPuesta = true;
    }

    private Rect zona() {
        if (visible != null && !visible.isEmpty()) return visible;
        if (contenedor != null) return new Rect(0, 0, contenedor.getWidth(), contenedor.getHeight());
        return new Rect(0, 0, 800, 480);
    }

    private void pasarARespaldo() {
        if (usarRespaldo) return;
        usarRespaldo = true;
        destruirMapa();
        if (contenedor != null) {
            respaldo.onSurfaceAvailable(contenedor);
            if (visible != null) respaldo.onVisibleAreaChanged(visible);
        }
    }

    private void destruirMapa() {
        if (vista != null) {
            try {
                vista.onPause();
                vista.onStop();
                vista.onDestroy();
            } catch (Throwable t) {
                Log.w(ETIQUETA, "Error al cerrar el mapa", t);
            }
        }
        if (presentacion != null) presentacion.dismiss();
        if (pantalla != null) pantalla.release();
        vista = null;
        presentacion = null;
        pantalla = null;
        mapa = null;
        estilo = null;
        estiloPedido = null;
        flecha = null;
        camaraEnViaje = false;
        camaraPuesta = false;
        rutaVacia = false;
    }

    /** Tu flecha azul, siempre hacia arriba (el mapa gira debajo), igual que en DibujoRuta. */
    private static final class Flecha extends View {
        private final Paint pintura = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path forma = new Path();
        private boolean ver;
        private float cx, cy, r;

        Flecha(Context ctx) {
            super(ctx);
        }

        void colocar(boolean ver, float cx, float cy, float r) {
            if (ver == this.ver && cx == this.cx && cy == this.cy && r == this.r) return;
            this.ver = ver;
            this.cx = cx;
            this.cy = cy;
            this.r = r;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            if (!ver) return;
            pintura.setStyle(Paint.Style.FILL);
            pintura.setColor(Color.WHITE);
            canvas.drawCircle(cx, cy, r * 1.12f, pintura);
            pintura.setColor(Color.rgb(0x25, 0x63, 0xeb));
            canvas.drawCircle(cx, cy, r, pintura);
            forma.reset();
            forma.moveTo(cx, cy - r * 0.62f);
            forma.lineTo(cx + r * 0.45f, cy + r * 0.5f);
            forma.lineTo(cx, cy + r * 0.25f);
            forma.lineTo(cx - r * 0.45f, cy + r * 0.5f);
            forma.close();
            pintura.setColor(Color.WHITE);
            canvas.drawPath(forma, pintura);
        }
    }
}
