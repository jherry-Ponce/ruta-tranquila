package pe.voytranqui.app.auto;

import android.content.Intent;

import androidx.annotation.NonNull;
import androidx.car.app.CarAppService;
import androidx.car.app.Screen;
import androidx.car.app.Session;
import androidx.car.app.validation.HostValidator;

/**
 * Voy Tranqui en Android Auto: aparece como app de navegación en la pantalla del carro y muestra la guía
 * del viaje que se inició en el celular.
 */
public class ServicioAuto extends CarAppService {

    @NonNull
    @Override
    public HostValidator createHostValidator() {
        // Por ahora se instala fuera de Play Store y para uso personal. Antes de publicarla, cambiar por una
        // lista de anfitriones permitidos (Android Auto de Google), como pide la guía de la librería.
        return HostValidator.ALLOW_ALL_HOSTS_VALIDATOR;
    }

    @NonNull
    @Override
    public Session onCreateSession() {
        return new Session() {
            @NonNull
            @Override
            public Screen onCreateScreen(@NonNull Intent intent) {
                return new PantallaViaje(getCarContext());
            }
        };
    }
}
