package pe.voytranqui.app.auto;

import android.os.Handler;
import android.os.Looper;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Estado del viaje que se muestra en Android Auto. Lo llena la web (modo viaje de public/viaje.js) a través
 * del plugin VoyTranquiAuto y lo lee la pantalla del carro. La guía la sigue calculando la web: aquí solo
 * se guarda lo último que dijo.
 */
public final class EstadoViaje {

    public interface Oyente {
        void alCambiar();
    }

    private static final EstadoViaje INSTANCIA = new EstadoViaje();

    public static EstadoViaje get() {
        return INSTANCIA;
    }

    private final Handler principal = new Handler(Looper.getMainLooper());
    private final List<Oyente> oyentes = new CopyOnWriteArrayList<>();
    private volatile Runnable alPedirTerminar;

    // Viaje
    public volatile boolean activo;
    public volatile boolean ensayo;
    public volatile String destino = "";
    /** Ruta: [lat, lon] por punto, y metros acumulados desde el inicio. */
    public volatile double[][] geometria = new double[0][];
    public volatile double[] acumulado = new double[0];

    // Último aviso de la web
    public volatile String instruccion;
    /** Tipo de maniobra de OpenRouteService (0 izquierda, 1 derecha, 6 derecho, 7 óvalo, 10 llegada...); null si no hay. */
    public volatile Integer tipo;
    /** Metros hasta la próxima maniobra; negativo si no se sabe. */
    public volatile double distancia = -1;
    public volatile double restanteMetros = -1;
    public volatile double restanteSegundos = -1;
    public volatile boolean conPosicion;
    public volatile double lat;
    public volatile double lon;
    /** Hacia dónde avanzas: 0 = norte, 90 = este. */
    public volatile double rumbo;
    /** Metros ya recorridos de la ruta. */
    public volatile double recorrido;

    private EstadoViaje() {}

    public void iniciar(String destino, double[][] geometria, boolean ensayo) {
        double[] acumulado = new double[geometria.length];
        for (int i = 1; i < geometria.length; i++) {
            acumulado[i] = acumulado[i - 1] + metros(geometria[i - 1], geometria[i]);
        }
        this.destino = destino == null ? "" : destino;
        this.geometria = geometria;
        this.acumulado = acumulado;
        this.ensayo = ensayo;
        this.recorrido = 0;
        this.activo = true;
        avisar();
    }

    public void terminar() {
        activo = false;
        instruccion = null;
        tipo = null;
        distancia = -1;
        restanteMetros = -1;
        restanteSegundos = -1;
        conPosicion = false;
        geometria = new double[0][];
        acumulado = new double[0];
        avisar();
    }

    public void avisar() {
        principal.post(() -> {
            for (Oyente o : oyentes) o.alCambiar();
        });
    }

    public void agregar(Oyente o) {
        oyentes.add(o);
    }

    public void quitar(Oyente o) {
        oyentes.remove(o);
    }

    /** El carro pide terminar (botón "Terminar" u otra app de navegación que empieza). */
    public void pedirTerminar() {
        Runnable r = alPedirTerminar;
        if (r != null) r.run();
        else terminar();
    }

    void alPedirTerminar(Runnable r) {
        alPedirTerminar = r;
    }

    // Misma proyección plana que la web (public/viaje.js): suficiente para el tamaño de Lima.
    static final double M_LAT = 110_574;
    static final double M_LON = 111_320 * Math.cos(Math.toRadians(-12.05));

    static double metros(double[] a, double[] b) {
        return Math.hypot((b[0] - a[0]) * M_LAT, (b[1] - a[1]) * M_LON);
    }
}
