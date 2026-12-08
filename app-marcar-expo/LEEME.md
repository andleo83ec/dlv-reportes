# Marcar DLV con Expo (iPhone y Android)

La misma app de marcación de `app-marcar/` (Capacitor, solo Android), hecha con Expo para tenerla también en iPhone. Abre la pantalla `/marcar` de la plataforma publicada, así que los cambios de esa pantalla **no** necesitan una app nueva.

`public/marcar.js` no cambia: la app le entrega el mismo contrato que la de Capacitor (`window.Capacitor.Plugins.Dlv` y `.App`).

| Función | Android (Capacitor) | Expo (iPhone y Android) |
|---|---|---|
| Cámara en vivo para la selfie | Sí | Sí |
| Ubicación y aviso de ubicación simulada | Sí | Sí |
| Marcar sin señal | Sí | Sí (en iPhone depende de `WKAppBoundDomains`, ya configurado) |
| «Abrir en la app» (`dlvmarcar://abrir?t=…`) | Sí | Sí |
| Fijar la pantalla del quiosco | La app bloquea el teléfono | Mantiene la pantalla encendida y explica cómo bloquear: Acceso guiado (iPhone) o Fijar apps (Android) |

## Estado

Código escrito y revisado, **todavía sin compilar ni probar en un teléfono**. Lo primero es una compilación de prueba (perfil `preview`).

## Para compilar con Expo (una sola vez)

1. Crear el proyecto en [expo.dev](https://expo.dev) con el nombre `marcar-dlv`.
2. En el proyecto → GitHub: conectar el repositorio `andleo83ec/dlv-reportes` con carpeta base `app-marcar-expo`.
3. Copiar el ID del proyecto en `app.json` (`expo.extra.eas.projectId`).
4. iPhone: hace falta la cuenta Apple Developer. La primera vez Expo pide iniciar sesión en Apple para crear la firma; ese paso lo hace el dueño de la cuenta.

Después las compilaciones se lanzan desde Claude (conector Expo) o desde expo.dev:

- `preview` → APK de Android para instalar directo, y app de iPhone para los teléfonos registrados.
- `production` → para Google Play y App Store / TestFlight.

## Ojo con Android

Usa el mismo identificador que la app actual (`ec.dlv.marcar`) pero otra firma: para instalarla en un teléfono que ya tiene la de Capacitor hay que desinstalar esa primero, y con ella se pierden las marcaciones guardadas sin enviar. Mientras no esté probada, los quioscos siguen con la app actual.
