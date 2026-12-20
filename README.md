# Kurs Navigation

Navigationsoberfläche auf Basis von OpenStreetMap-Daten, als Web-App und als Android-App.

- `web/navi.html` – die Navigation (Karte: OpenFreeMap, Suche: Photon, Routing: Valhalla)
- `web/server.py` – Server für einen Mini-PC mit USB-GPS-Maus (gpsd): `python3 web/server.py`
- `app/` – Android-App, die `web/navi.html` im Vollbild zeigt, mit GPS und Sprachausgabe des Geräts
- `demo/index.html` – Demo mit erfundenem Stadtplan, läuft ohne Internet-Dienste

## APK

Jeder Push auf `main` baut eine Debug-APK und legt sie unter **Releases** ab.
Lokal: `./gradlew assembleDebug` (Android SDK nötig).

Die Debug-APK wird bei jedem Build mit einem neuen Schlüssel signiert. Vor dem Installieren
einer neueren Version muss die alte App deshalb deinstalliert werden.

Die Dienste-Adressen stehen in `web/navi.html` im Block `CFG`. Die öffentlichen Server sind
für privaten Gebrauch gedacht; für mehr Last eigene Instanzen eintragen.
