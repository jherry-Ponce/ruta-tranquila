package pe.voytranqui.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import pe.voytranqui.app.auto.PluginAuto;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugin propio para mostrar la guía en Android Auto (antes de super.onCreate, como pide Capacitor).
        registerPlugin(PluginAuto.class);
        super.onCreate(savedInstanceState);
        // Android 13+: sin este permiso no se ve la notificación fija que mantiene la guía activa
        // con la pantalla apagada.
        if (Build.VERSION.SDK_INT >= 33
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }
    }
}
