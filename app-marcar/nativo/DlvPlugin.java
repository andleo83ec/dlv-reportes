package ec.dlv.marcar;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Lo que la pantalla web no puede hacer sola. Desde la página: Capacitor.Plugins.Dlv.<método>()
//   fijar()           fija la app en pantalla (quiosco) y mantiene la pantalla encendida
//   soltar()          deshace lo anterior
//   ubicacionFalsa()  { falsa: true } si el teléfono está entregando una ubicación simulada
@CapacitorPlugin(name = "Dlv")
public class DlvPlugin extends Plugin {

    @PluginMethod
    public void fijar(PluginCall call) {
        final Activity a = getActivity();
        a.runOnUiThread(() -> {
            try {
                a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                a.startLockTask();
                call.resolve();
            } catch (Exception e) {
                call.reject("No se pudo fijar la pantalla");
            }
        });
    }

    @PluginMethod
    public void soltar(PluginCall call) {
        final Activity a = getActivity();
        a.runOnUiThread(() -> {
            try {
                a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                a.stopLockTask();
            } catch (Exception e) {
                // ya estaba suelta
            }
            call.resolve();
        });
    }

    @SuppressLint("MissingPermission")
    @SuppressWarnings("deprecation")
    @PluginMethod
    public void ubicacionFalsa(PluginCall call) {
        boolean falsa = false;
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            long ahora = System.currentTimeMillis();
            for (String proveedor : lm.getProviders(true)) {
                Location l = lm.getLastKnownLocation(proveedor);
                if (l == null || ahora - l.getTime() > 10 * 60 * 1000) continue;   // solo lecturas recientes
                boolean simulada = Build.VERSION.SDK_INT >= 31 ? l.isMock() : l.isFromMockProvider();
                if (simulada) falsa = true;
            }
        } catch (Exception e) {
            // sin permiso de ubicación todavía: no se puede saber
        }
        JSObject r = new JSObject();
        r.put("falsa", falsa);
        call.resolve(r);
    }
}
