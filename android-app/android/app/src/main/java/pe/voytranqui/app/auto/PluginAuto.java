package pe.voytranqui.app.auto;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

/**
 * Puente entre la web y Android Auto. La web se carga remota y sin @capacitor/core, así que lo llama con
 * Capacitor.nativePromise('VoyTranquiAuto', método, opciones) y escucha "terminar" con
 * Capacitor.nativeCallback('VoyTranquiAuto', 'addListener', { eventName: 'terminar' }, ...).
 */
@CapacitorPlugin(name = "VoyTranquiAuto")
public class PluginAuto extends Plugin {

    @Override
    public void load() {
        // Cuando el carro pide terminar, se avisa a la web, que cierra el viaje como con su botón.
        EstadoViaje.get().alPedirTerminar(() -> {
            if (hasListeners("terminar")) notifyListeners("terminar", new JSObject());
            else EstadoViaje.get().terminar();
        });
    }

    /** { destino, geometria: [[lat, lon], ...], ensayo } */
    @PluginMethod
    public void iniciar(PluginCall call) {
        JSArray lista = call.getArray("geometria");
        if (lista == null || lista.length() < 2) {
            call.reject("Falta la geometría de la ruta");
            return;
        }
        try {
            double[][] geometria = new double[lista.length()][];
            for (int i = 0; i < lista.length(); i++) {
                JSONArray p = lista.getJSONArray(i);
                geometria[i] = new double[] { p.getDouble(0), p.getDouble(1) };
            }
            EstadoViaje.get().iniciar(call.getString("destino", ""), geometria, Boolean.TRUE.equals(call.getBoolean("ensayo", false)));
            call.resolve();
        } catch (Exception e) {
            call.reject("Geometría inválida", e);
        }
    }

    /** { instruccion, tipo, distancia, restanteMetros, restanteSegundos, lat, lon, rumbo, recorrido } */
    @PluginMethod
    public void actualizar(PluginCall call) {
        EstadoViaje e = EstadoViaje.get();
        e.instruccion = call.getString("instruccion");
        Double tipo = numero(call, "tipo");
        e.tipo = tipo == null ? null : (int) Math.round(tipo);
        e.distancia = numero(call, "distancia", -1);
        e.restanteMetros = numero(call, "restanteMetros", -1);
        e.restanteSegundos = numero(call, "restanteSegundos", -1);
        Double lat = numero(call, "lat");
        Double lon = numero(call, "lon");
        if (lat != null && lon != null) {
            e.lat = lat;
            e.lon = lon;
            e.conPosicion = true;
        }
        e.rumbo = numero(call, "rumbo", e.rumbo);
        e.recorrido = numero(call, "recorrido", e.recorrido);
        e.avisar();
        call.resolve();
    }

    @PluginMethod
    public void terminar(PluginCall call) {
        EstadoViaje.get().terminar();
        call.resolve();
    }

    private static double numero(PluginCall call, String clave, double siFalta) {
        Double v = numero(call, clave);
        return v == null ? siFalta : v;
    }

    /** Cualquier número que llegue de JSON (entero o decimal); null si falta o es null. */
    private static Double numero(PluginCall call, String clave) {
        Object v = call.getData().opt(clave);
        return v instanceof Number ? ((Number) v).doubleValue() : null;
    }
}
