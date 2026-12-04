package ec.dlv.marcar;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

// Actividad única de la app: abre la pantalla de marcación y registra las funciones propias de Android.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DlvPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
