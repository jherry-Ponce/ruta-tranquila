package pe.voytranqui.app.auto;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.view.Surface;

import androidx.annotation.NonNull;
import androidx.car.app.SurfaceCallback;
import androidx.car.app.SurfaceContainer;

/**
 * Dibuja el fondo de la pantalla del carro: la ruta y tu flecha, con la calle por la que vas hacia arriba.
 * Sin mapa de calles: es el respaldo de MapaAuto cuando el mapa no carga (sin internet o error de MapLibre).
 */
class DibujoRuta implements SurfaceCallback {

    private static final int FONDO = Color.rgb(0x1b, 0x22, 0x26);
    private static final int RUTA = Color.rgb(0x22, 0xc5, 0x5e);
    private static final int RECORRIDO = Color.rgb(0x4b, 0x55, 0x63);
    private static final int FLECHA = Color.rgb(0x25, 0x63, 0xeb);
    private static final double METROS_A_LA_VISTA = 350; // por delante de tu posición

    private SurfaceContainer contenedor;
    private Rect visible;

    private final Paint pintura = new Paint(Paint.ANTI_ALIAS_FLAG);

    @Override
    public void onSurfaceAvailable(@NonNull SurfaceContainer contenedor) {
        this.contenedor = contenedor;
        dibujar();
    }

    @Override
    public void onVisibleAreaChanged(@NonNull Rect visible) {
        this.visible = visible;
        dibujar();
    }

    @Override
    public void onStableAreaChanged(@NonNull Rect estable) {
        if (visible == null) visible = estable;
        dibujar();
    }

    @Override
    public void onSurfaceDestroyed(@NonNull SurfaceContainer contenedor) {
        this.contenedor = null;
    }

    void dibujar() {
        SurfaceContainer c = contenedor;
        if (c == null) return;
        Surface surface = c.getSurface();
        if (surface == null || !surface.isValid()) return;
        Canvas canvas;
        try {
            canvas = surface.lockCanvas(null);
        } catch (Exception e) {
            return;
        }
        try {
            pintar(canvas, c.getWidth(), c.getHeight());
        } finally {
            surface.unlockCanvasAndPost(canvas);
        }
    }

    private void pintar(Canvas canvas, int ancho, int alto) {
        canvas.drawColor(FONDO);
        EstadoViaje e = EstadoViaje.get();
        double[][] g = e.geometria;
        if (!e.activo || g.length < 2) return;

        Rect zona = visible != null && !visible.isEmpty() ? visible : new Rect(0, 0, ancho, alto);
        // Tu posición va abajo del centro de la zona libre, para ver más camino por delante.
        float cx = zona.exactCenterX();
        float cy = zona.top + zona.height() * 0.72f;
        double escala = zona.height() * 0.62 / METROS_A_LA_VISTA; // píxeles por metro

        double lat0 = e.conPosicion ? e.lat : g[0][0];
        double lon0 = e.conPosicion ? e.lon : g[0][1];
        double giro = Math.toRadians(e.rumbo);
        double cos = Math.cos(giro);
        double sin = Math.sin(giro);

        Path recorrido = new Path();
        Path falta = new Path();
        boolean empezoRecorrido = false;
        boolean empezoFalta = false;
        double[] acumulado = e.acumulado;
        for (int i = 0; i < g.length; i++) {
            double x = (g[i][1] - lon0) * EstadoViaje.M_LON;
            double y = (g[i][0] - lat0) * EstadoViaje.M_LAT;
            // Girar para que tu sentido de avance quede hacia arriba.
            double xr = x * cos - y * sin;
            double yr = x * sin + y * cos;
            float px = (float) (cx + xr * escala);
            float py = (float) (cy - yr * escala);
            boolean pasado = i < acumulado.length && acumulado[i] < e.recorrido;
            boolean siguientePasado = i + 1 < acumulado.length && acumulado[i + 1] < e.recorrido;
            if (pasado || siguientePasado) {
                if (!empezoRecorrido) recorrido.moveTo(px, py);
                else recorrido.lineTo(px, py);
                empezoRecorrido = true;
            }
            if (!pasado) {
                if (!empezoFalta) falta.moveTo(px, py);
                else falta.lineTo(px, py);
                empezoFalta = true;
            }
        }

        float grosor = Math.max(8f, zona.height() / 36f);
        pintura.setStyle(Paint.Style.STROKE);
        pintura.setStrokeCap(Paint.Cap.ROUND);
        pintura.setStrokeJoin(Paint.Join.ROUND);
        pintura.setStrokeWidth(grosor);
        pintura.setColor(RECORRIDO);
        canvas.drawPath(recorrido, pintura);
        pintura.setColor(Color.rgb(0x0b, 0x3d, 0x22));
        pintura.setStrokeWidth(grosor * 1.6f);
        canvas.drawPath(falta, pintura);
        pintura.setColor(RUTA);
        pintura.setStrokeWidth(grosor);
        canvas.drawPath(falta, pintura);

        // Destino
        double[] fin = g[g.length - 1];
        double xf = (fin[1] - lon0) * EstadoViaje.M_LON;
        double yf = (fin[0] - lat0) * EstadoViaje.M_LAT;
        float fx = (float) (cx + (xf * cos - yf * sin) * escala);
        float fy = (float) (cy - (xf * sin + yf * cos) * escala);
        pintura.setStyle(Paint.Style.FILL);
        pintura.setColor(Color.rgb(0xdc, 0x26, 0x26));
        canvas.drawCircle(fx, fy, grosor * 1.3f, pintura);

        // Tu flecha, siempre hacia arriba
        float r = Math.max(18f, zona.height() / 16f);
        pintura.setColor(Color.WHITE);
        canvas.drawCircle(cx, cy, r * 1.12f, pintura);
        pintura.setColor(FLECHA);
        canvas.drawCircle(cx, cy, r, pintura);
        Path flecha = new Path();
        flecha.moveTo(cx, cy - r * 0.62f);
        flecha.lineTo(cx + r * 0.45f, cy + r * 0.5f);
        flecha.lineTo(cx, cy + r * 0.25f);
        flecha.lineTo(cx - r * 0.45f, cy + r * 0.5f);
        flecha.close();
        pintura.setColor(Color.WHITE);
        canvas.drawPath(flecha, pintura);
    }
}
