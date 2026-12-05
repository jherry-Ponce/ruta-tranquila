package pe.voytranqui.app.auto;

import androidx.annotation.NonNull;
import androidx.car.app.AppManager;
import androidx.car.app.CarContext;
import androidx.car.app.Screen;
import androidx.car.app.model.Action;
import androidx.car.app.model.ActionStrip;
import androidx.car.app.model.CarIcon;
import androidx.car.app.model.DateTimeWithZone;
import androidx.car.app.model.Distance;
import androidx.car.app.model.Template;
import androidx.car.app.navigation.NavigationManager;
import androidx.car.app.navigation.NavigationManagerCallback;
import androidx.car.app.navigation.model.Maneuver;
import androidx.car.app.navigation.model.MessageInfo;
import androidx.car.app.navigation.model.NavigationTemplate;
import androidx.car.app.navigation.model.RoutingInfo;
import androidx.car.app.navigation.model.Step;
import androidx.car.app.navigation.model.TravelEstimate;
import androidx.core.graphics.drawable.IconCompat;
import androidx.lifecycle.DefaultLifecycleObserver;
import androidx.lifecycle.LifecycleOwner;

import java.util.TimeZone;

import pe.voytranqui.app.R;

/**
 * Pantalla de Voy Tranqui en el carro: arriba la próxima indicación (la misma que dice la voz), abajo el
 * tiempo y la distancia que faltan, y de fondo el mapa de calles (MapaAuto) con la ruta y tu flecha, con tu
 * calle hacia arriba.
 */
public class PantallaViaje extends Screen implements EstadoViaje.Oyente {

    private final MapaAuto mapa;
    private final NavigationManager navegacion;
    private boolean navegando;

    public PantallaViaje(@NonNull CarContext carContext) {
        super(carContext);
        mapa = new MapaAuto(carContext);
        carContext.getCarService(AppManager.class).setSurfaceCallback(mapa);
        navegacion = carContext.getCarService(NavigationManager.class);
        navegacion.setNavigationManagerCallback(new NavigationManagerCallback() {
            @Override
            public void onStopNavigation() {
                // Android Auto pide parar (por ejemplo, se empezó a navegar con otra app).
                EstadoViaje.get().pedirTerminar();
            }
        });
        getLifecycle().addObserver(new DefaultLifecycleObserver() {
            @Override
            public void onCreate(@NonNull LifecycleOwner owner) {
                EstadoViaje.get().agregar(PantallaViaje.this);
                alCambiar();
            }

            @Override
            public void onDestroy(@NonNull LifecycleOwner owner) {
                EstadoViaje.get().quitar(PantallaViaje.this);
                if (navegando) navegacion.navigationEnded();
                navegando = false;
            }
        });
    }

    @Override
    public void alCambiar() {
        boolean activo = EstadoViaje.get().activo;
        if (activo && !navegando) {
            navegacion.navigationStarted();
            navegando = true;
        } else if (!activo && navegando) {
            navegacion.navigationEnded();
            navegando = false;
        }
        mapa.actualizar();
        invalidate();
    }

    @NonNull
    @Override
    public Template onGetTemplate() {
        EstadoViaje e = EstadoViaje.get();
        Action accion = e.activo
            ? new Action.Builder().setTitle("Terminar").setOnClickListener(() -> EstadoViaje.get().pedirTerminar()).build()
            : new Action.Builder().setTitle("Voy Tranqui").setOnClickListener(() -> {}).build();
        NavigationTemplate.Builder plantilla = new NavigationTemplate.Builder()
            .setActionStrip(new ActionStrip.Builder().addAction(accion).build());

        if (!e.activo) {
            plantilla.setNavigationInfo(new MessageInfo.Builder("Elige tu ruta en el celular")
                .setText("Abre Voy Tranqui, busca tu ruta y toca \"Iniciar viaje con voz\".")
                .build());
        } else if (e.instruccion == null || e.tipo == null || e.distancia < 0) {
            plantilla.setNavigationInfo(new MessageInfo.Builder(e.instruccion != null ? e.instruccion : "Buscando tu ubicación…")
                .setText(e.ensayo ? "Ensayo de la ruta" : (e.destino.isEmpty() ? "Voy Tranqui" : "Hacia " + e.destino))
                .build());
        } else {
            Maneuver maniobra = new Maneuver.Builder(tipoManiobra(e.tipo)).setIcon(icono(e.tipo)).build();
            Step paso = new Step.Builder(e.instruccion).setManeuver(maniobra).build();
            plantilla.setNavigationInfo(new RoutingInfo.Builder().setCurrentStep(paso, distancia(e.distancia)).build());
        }

        if (e.activo && e.restanteMetros >= 0 && e.restanteSegundos >= 0) {
            long llegada = System.currentTimeMillis() + Math.round(e.restanteSegundos * 1000);
            plantilla.setDestinationTravelEstimate(
                new TravelEstimate.Builder(distancia(e.restanteMetros), DateTimeWithZone.create(llegada, TimeZone.getDefault()))
                    .setRemainingTimeSeconds(Math.round(e.restanteSegundos))
                    .build());
        }
        return plantilla.build();
    }

    private static Distance distancia(double metros) {
        if (metros >= 1000) return Distance.create(Math.round(metros / 100) / 10.0, Distance.UNIT_KILOMETERS);
        return Distance.create(Math.max(10, Math.round(metros / 10) * 10), Distance.UNIT_METERS);
    }

    // Tipos de maniobra de OpenRouteService → Android Auto. En Perú se maneja por la derecha: los óvalos
    // se recorren en sentido antihorario (CCW).
    private static int tipoManiobra(int tipo) {
        switch (tipo) {
            case 0: return Maneuver.TYPE_TURN_NORMAL_LEFT;
            case 1: return Maneuver.TYPE_TURN_NORMAL_RIGHT;
            case 2: return Maneuver.TYPE_TURN_SHARP_LEFT;
            case 3: return Maneuver.TYPE_TURN_SHARP_RIGHT;
            case 4: return Maneuver.TYPE_TURN_SLIGHT_LEFT;
            case 5: return Maneuver.TYPE_TURN_SLIGHT_RIGHT;
            case 6: return Maneuver.TYPE_STRAIGHT;
            case 7: return Maneuver.TYPE_ROUNDABOUT_ENTER_CCW;
            case 8: return Maneuver.TYPE_ROUNDABOUT_EXIT_CCW;
            case 9: return Maneuver.TYPE_U_TURN_LEFT;
            case 10: return Maneuver.TYPE_DESTINATION;
            case 11: return Maneuver.TYPE_DEPART;
            case 12: return Maneuver.TYPE_KEEP_LEFT;
            case 13: return Maneuver.TYPE_KEEP_RIGHT;
            default: return Maneuver.TYPE_STRAIGHT;
        }
    }

    private CarIcon icono(int tipo) {
        int recurso;
        switch (tipo) {
            case 0: case 2: case 4: case 12: recurso = R.drawable.auto_izquierda; break;
            case 1: case 3: case 5: case 13: recurso = R.drawable.auto_derecha; break;
            case 7: case 8: recurso = R.drawable.auto_ovalo; break;
            case 9: recurso = R.drawable.auto_vuelta_u; break;
            case 10: recurso = R.drawable.auto_llegada; break;
            default: recurso = R.drawable.auto_derecho;
        }
        return new CarIcon.Builder(IconCompat.createWithResource(getCarContext(), recurso)).build();
    }
}
