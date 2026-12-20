# Navigation

Navigation fürs Auto auf Basis von OpenStreetMap-Daten, als Web-App und als Android-App.
Ohne Konto, ohne Statistik, ohne Google-Dienste.

- `web/` – die Oberfläche (`navi.html`, `app.js`, `app.css`) samt Kartenbibliothek und Schriften in `vendor/`
- `web/maptheme.js` – eigene Kartenoptik: färbt den Stil von OpenFreeMap für Tag und Nacht um (in den Einstellungen abschaltbar)
- `web/server.py` – Server für einen Mini-PC mit USB-GPS-Maus (gpsd): `python3 web/server.py`
  (eigene Karten- oder Routing-Server zusätzlich mit `--allow-host NAME` freigeben)
- `app/` – Android-App, die `web/` im Vollbild zeigt, mit GPS und Sprachausgabe des Geräts
- `demo/index.html` – Demo mit erfundenem Stadtplan, läuft ohne Internet-Dienste

## Datenschutz und Sicherheit

- Nach außen gehen nur Anfragen an die eingestellten Dienste: Kartenkacheln (OpenFreeMap),
  Suche (Photon) und Routing (Valhalla/FOSSGIS). Deren Betreiber sehen IP-Adresse, Kartenausschnitte,
  Suchbegriffe sowie Start und Ziel. Alle drei lassen sich in den Einstellungen durch eigene Server ersetzen.
- Geschäfte, Restaurants, Tankstellen usw. kommen aus den ohnehin geladenen Kartendaten: Antippen auf der Karte und die
  Schnellsuche „in der Nähe“ lösen keine zusätzliche Anfrage aus.
- Stopps an der Route (Tankstellen, Rastplätze, Ladestationen) sind standardmäßig aus. Eingeschaltet geht der Verlauf
  der nächsten 80 km an den Overpass-Dienst (`overpass-api.de`, in den Einstellungen änderbar).
  Details zu Orten (nur wenn eingeschaltet) kommen ebenfalls von Overpass; fällt er aus, von der Ortssuche von
  OpenStreetMap (`nominatim.openstreetmap.org`). Gesendet wird die Position des angetippten Ortes.
- Das Höhenprofil für „Gelände“ und „Zu Fuß“ kommt vom ohnehin genutzten Routing-Dienst.
- Das Geländerelief ist standardmäßig aus. Eingeschaltet lädt die Karte Höhenkacheln (AWS Terrain Tiles auf Amazon S3,
  in den Einstellungen änderbar); der Betreiber sieht IP-Adresse und Kartenausschnitte.
- Autobahn-Meldungen (Baustellen, Sperrungen, Warnungen der Autobahn GmbH) sind standardmäßig aus. Eingeschaltet
  gehen nur die Nummern der Autobahnen auf der Route an `verkehr.autobahn.de`, über eine feste Weiterleitung in App bzw. `server.py`.
- Kartenbibliothek (MapLibre GL JS) und Schriften (Barlow) liegen im Paket, es wird nichts von CDNs geladen.
- Eine Content-Security-Policy erlaubt nur eigene Skripte; Verbindungen nur über https.
- Suchvorschläge beim Tippen sind standardmäßig aus, der Standort wird der Suche nur auf etwa 10 km gerundet mitgegeben.
- Verlauf, Zuhause/Arbeit, gespeicherte Orte und der gemerkte Parkplatz bleiben auf dem Gerät und lassen sich in den Einstellungen löschen.
- Android: kein Backup der App-Daten, kein Klartextverkehr, Webansicht ohne Datei- und Standortzugriff,
  optionaler Schutz vor Screenshots. `server.py` lauscht nur auf localhost (`--lan` öffnet es fürs Netz).

- Ziele aus anderen Apps (`geo:`-Links) werden nur angezeigt; Suche und Route starten erst nach einem Tippen.
- Build: Actions auf feste Commits gepinnt, Schreibrechte nur im Release-Job, die mitgelieferte
  Kartenbibliothek wird bei jedem Build gegen das npm-Original geprüft und per Prüfsumme (SRI) geladen.

## Quellenhinweis

Der Hinweis „© OpenStreetMap“ erscheint kurz beim Start; die vollständigen Angaben stehen in den Einstellungen
unter „Karte und Lizenzen“. Die Lizenz der Kartendaten verlangt diese Nennung.

## GrapheneOS

- Läuft ohne Play-Dienste; der Standort kommt direkt vom System.
- GrapheneOS bringt keine Sprachausgabe mit. Für Ansagen eine freie Sprachausgabe mit deutscher Stimme
  installieren und als Standard wählen; die App zeigt den Status in den Einstellungen.
- Hell/Dunkel folgt dem System; ab Android 12 übernimmt die App auf Wunsch die Systemfarben (Material You),
  auch für das App-Symbol.
- Die Zielführung läuft im Hintergrund weiter (Vordergrunddienst mit Benachrichtigung, nur während einer Fahrt).
- Die App nimmt `geo:`-Links aus anderen Apps als Ziel an.

## APK

Jeder Push auf `main` baut eine APK und legt sie mit Prüfsumme unter **Releases** ab.
Lokal: `./gradlew assembleDebug` (Android SDK nötig).

Sind im Repo die Secrets `NAV_KEYSTORE_B64` (Keystore, base64) und `NAV_KEYSTORE_PASSWORD` gesetzt,
wird die APK mit diesem festen Schlüssel signiert: Updates lassen sich dann über die alte Version
installieren, und der Zertifikat-Fingerabdruck in den Release-Notizen bleibt gleich. Ohne Secrets entsteht
eine Debug-APK mit wechselndem Schlüssel, vor jedem Update muss die alte App dann deinstalliert werden.

Gradle und alle Build-Abhängigkeiten werden gegen feste Prüfsummen geprüft. Nach einer Aktualisierung von Abhängigkeiten
einmal den Workflow „Prüfsummen erzeugen“ starten (Actions → Run workflow), sonst bricht der Build ab. Mehr in `SECURITY.md`.

Lizenzen der mitgelieferten Bibliotheken liegen in `web/vendor/`.
