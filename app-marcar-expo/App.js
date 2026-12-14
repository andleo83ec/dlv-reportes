// App «Marcar DLV» para iPhone y Android (Expo).
// Abre la pantalla /marcar de la plataforma publicada, así que los cambios de esa pantalla NO necesitan una app nueva.
// La pantalla web ya sabe hablar con la app Android de Capacitor (window.Capacitor.Plugins.Dlv y .App);
// aquí se le entrega ese mismo contrato, de modo que public/marcar.js funciona sin tocarlo:
//   Dlv.fijar()           mantiene la pantalla encendida (quiosco) y explica cómo bloquear el teléfono en la app
//   Dlv.soltar()          deshace lo anterior
//   Dlv.ubicacionFalsa()  { falsa: true } si el teléfono está entregando una ubicación simulada
//   App.getLaunchUrl() / App.addListener("appUrlOpen")   enlace dlvmarcar://abrir?t=<enlace>
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Linking, PermissionsAndroid, Platform, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import * as Location from "expo-location";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";

const BASE = "https://dlv-plataforma.aleon-181.workers.dev";
const INICIO = BASE + "/marcar";
const FONDO = "#f4f4f5", TINTA = "#18181b", GRIS = "#71717a";
const esNuestra = (url) => typeof url === "string" && (url === BASE || url.startsWith(BASE + "/"));

// Se ejecuta en la página antes que sus propios scripts: el puente que marcar.js espera encontrar.
const PUENTE = `(function () {
  if (window.Capacitor) return;
  var n = 0, espera = {}, oyentes = [];
  function pedir(tipo) {
    return new Promise(function (ok, no) {
      var id = ++n; espera[id] = { ok: ok, no: no };
      window.ReactNativeWebView.postMessage(JSON.stringify({ id: id, tipo: tipo }));
    });
  }
  window.__dlv = {
    responder: function (id, bien, valor) { var e = espera[id]; if (!e) return; delete espera[id]; (bien ? e.ok : e.no)(valor); },
    enlace: function (url) { oyentes.forEach(function (f) { try { f({ url: url }); } catch (_) {} }); }
  };
  window.Capacitor = {
    isNativePlatform: function () { return true; },
    getPlatform: function () { return ${JSON.stringify(Platform.OS)}; },
    Plugins: {
      Dlv: {
        fijar: function () { return pedir("fijar"); },
        soltar: function () { return pedir("soltar"); },
        ubicacionFalsa: function () { return pedir("ubicacionFalsa"); }
      },
      App: {
        getLaunchUrl: function () { return pedir("enlaceInicial"); },
        addListener: function (evento, f) {
          if (evento === "appUrlOpen") oyentes.push(f);
          return Promise.resolve({ remove: function () { oyentes = oyentes.filter(function (x) { return x !== f; }); } });
        }
      }
    }
  };
})(); true;`;

const COMO_BLOQUEAR = Platform.OS === "ios"
  ? "La pantalla ya no se apaga. Para que nadie salga de la app, activa Acceso guiado: Ajustes → Accesibilidad → Acceso guiado, y luego triple clic en el botón lateral con esta app abierta."
  : "La pantalla ya no se apaga. Para que nadie salga de la app, usa «Fijar apps» de Android: Ajustes → Seguridad → Fijar apps, y luego fija Marcar DLV desde la vista de apps recientes.";

async function pedirPermisos() {
  try {
    if (Platform.OS === "android") await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
  } catch (_) {}
  try { await Location.requestForegroundPermissionsAsync(); } catch (_) {}
}

async function atender(tipo) {
  if (tipo === "fijar") { await activateKeepAwakeAsync("quiosco"); Alert.alert("Pantalla del quiosco", COMO_BLOQUEAR); return null; }
  if (tipo === "soltar") { try { await deactivateKeepAwake("quiosco"); } catch (_) {} return null; }
  if (tipo === "ubicacionFalsa") {
    // solo lecturas recientes, igual que la app de Capacitor
    try { const p = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60 * 1000 }); return { falsa: !!(p && p.mocked) }; }
    catch (_) { return { falsa: false }; }   // sin permiso de ubicación todavía: no se puede saber
  }
  if (tipo === "enlaceInicial") { const url = await Linking.getInitialURL(); return url ? { url } : null; }
  throw new Error("Función desconocida: " + tipo);
}

export default function App() {
  const web = useRef(null);
  const [listo, setListo] = useState(false);      // permisos ya pedidos: la página puede leer el GPS al abrir
  const [caida, setCaida] = useState(false);      // la página no abrió (sin conexión la primera vez)
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => { pedirPermisos().finally(() => setListo(true)); }, []);

  // «Abrir en la app» con la app ya abierta
  useEffect(() => {
    const s = Linking.addEventListener("url", ({ url }) => {
      if (web.current) web.current.injectJavaScript(`window.__dlv && window.__dlv.enlace(${JSON.stringify(url)}); true;`);
    });
    return () => s.remove();
  }, []);

  const alMensaje = useCallback(async (e) => {
    if (!esNuestra(e.nativeEvent.url)) return;     // solo la plataforma DLV puede pedir funciones del teléfono
    let m; try { m = JSON.parse(e.nativeEvent.data); } catch (_) { return; }
    if (!m || typeof m.id !== "number" || typeof m.tipo !== "string") return;
    let bien = true, valor = null;
    try { valor = await atender(m.tipo); } catch (err) { bien = false; valor = String((err && err.message) || err); }
    if (web.current) web.current.injectJavaScript(`window.__dlv && window.__dlv.responder(${m.id}, ${bien}, ${JSON.stringify(valor)}); true;`);
  }, []);

  // La app solo navega dentro de la plataforma; cualquier otro enlace se abre en el navegador del teléfono
  const alNavegar = useCallback((r) => {
    if (esNuestra(r.url) || /^(about|blob|data):/i.test(r.url)) return true;
    if (r.isTopFrame !== false && /^https?:/i.test(r.url)) Linking.openURL(r.url).catch(() => {});
    return false;
  }, []);

  const reintentar = () => { setCaida(false); setVuelta((v) => v + 1); };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" backgroundColor={FONDO} />
      <SafeAreaView style={est.todo} edges={["top", "bottom", "left", "right"]}>
        {caida ? (
          <View style={est.centro}>
            <View style={est.sello}><Text style={est.selloTxt}>DLV</Text></View>
            <Text style={est.titulo}>Sin conexión</Text>
            <Text style={est.sub}>La primera vez la app necesita internet para abrir tu enlace. Después ya se puede marcar sin señal.</Text>
            <Pressable style={est.boton} onPress={reintentar}><Text style={est.botonTxt}>Reintentar</Text></Pressable>
          </View>
        ) : listo ? (
          <WebView
            key={vuelta}
            ref={web}
            source={{ uri: INICIO }}
            style={est.todo}
            originWhitelist={["https://*", "about:*", "blob:*", "data:*"]}
            injectedJavaScriptBeforeContentLoaded={PUENTE}
            onMessage={alMensaje}
            onShouldStartLoadWithRequest={alNavegar}
            onError={() => setCaida(true)}
            javaScriptEnabled
            domStorageEnabled
            cacheEnabled
            geolocationEnabled
            mediaPlaybackRequiresUserAction={false}
            allowsInlineMediaPlayback
            mediaCapturePermissionGrantType="grant"
            limitsNavigationsToAppBoundDomains
            contentInsetAdjustmentBehavior="never"
            setSupportMultipleWindows={false}
            overScrollMode="never"
            bounces={false}
          />
        ) : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const est = StyleSheet.create({
  todo: { flex: 1, backgroundColor: FONDO },
  centro: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  sello: { width: 64, height: 64, borderRadius: 16, backgroundColor: TINTA, alignItems: "center", justifyContent: "center", marginBottom: 16 },
  selloTxt: { color: "#fff", fontWeight: "800", fontSize: 18 },
  titulo: { fontSize: 21, fontWeight: "700", color: TINTA, marginBottom: 8 },
  sub: { color: GRIS, textAlign: "center", maxWidth: 300, marginBottom: 20 },
  boton: { backgroundColor: TINTA, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 20 },
  botonTxt: { color: "#fff", fontWeight: "600", fontSize: 16 },
});
