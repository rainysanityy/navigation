# Sicherheit

Diese Datei beschreibt, wovor die App schützt, wie, und was offen ist.

## Wovor

1. **Manipulierte Antworten der Dienste** (Karte, Suche, Routing, Overpass, Autobahn-Schnittstelle): Sie sollen weder Code
   einschleusen noch die App in einen falschen Zustand bringen.
2. **Abfluss von Daten** an Stellen, die der Nutzer nicht freigegeben hat.
3. **Andere Apps und Webseiten**, die die App über Links fernsteuern oder ihr Fenster überlagern.
4. **Angriffe auf die Lieferkette**: veränderte Bibliotheken oder Build-Bausteine.

## Wie

### Oberfläche (`web/`)

- **Content-Security-Policy**: nur eigene Skripte und Stile, keine Inline-Skripte, keine Frames, Verbindungen nur über https.
- **Trusted Types** sind erzwungen. HTML gelangt nur über `html()`/`addHTML()` in `app.js` ins Dokument (Regel `nav`);
  fremder Code darf nur den Karten-Worker starten (Regel `default` in `tt.js`). Text aus Diensten läuft immer durch `esc()`
  oder wird als reiner Text gesetzt.
- **Ein Netzwerkzugang** (`api()`): ohne Cookies und Referrer, mit Zeitlimit und Größengrenze, nur JSON.
- **Gespeicherte Einstellungen** werden beim Start wie fremde Daten geprüft: nur bekannte Schalter mit Ja/Nein-Werten,
  nur bekannte Modi, nur gültige Koordinaten. Tabellen werden nur über eigene Schlüssel gelesen.
- **Prüfung fremder Daten**: Routen (`buildRoute`), Suchtreffer (`placeFrom`), Stopps, Meldungen, Höhen und Tempolimits werden
  auf Typ, Wertebereich und Menge geprüft, Texte gekürzt. Gespeicherte Orte werden beim Lesen genauso geprüft.
- **Bekannte Lücken**: Der Workflow „Bibliotheken prüfen“ gleicht die mitgelieferten Versionen wöchentlich mit
  Sicherheitsmeldungen ab. MapLibre GL JS steht deshalb auf 5.24.1 (behebt GHSA-jrc7-96c5-q579, eine Lücke im
  HTML-Filter der Bibliothek; die betroffene Quellenangabe-Leiste nutzt die App ohnehin nicht).
- **Ablauf**: Der Verlauf verschwindet nach 30 Tagen, der gemerkte Parkplatz nach 14 Tagen.
- **Kartenbibliothek** liegt im Paket, wird per Prüfsumme (SRI) geladen und bei jedem Build mit dem npm-Original verglichen.

### Android-App (`app/`)

- **Server-Freigabeliste in der App**, an zwei Stellen durchgesetzt: Die App verwirft Anfragen an nicht freigegebene
  Server (`shouldInterceptRequest`), und sie liefert die Seite mit einer Content-Security-Policy aus, die die
  freigegebenen Server einzeln nennt. Die zweite Stelle ist nötig, weil WebSockets und ähnliche Verbindungen an der
  ersten vorbeigehen. Weitere Server gibt allein der Nutzer in einem Dialog des Systems frei; danach lädt die Seite neu.
- **Stillgelegte Netzwerkwege**: WebSocket, WebRTC, EventSource, WebTransport und `sendBeacon` sind im Dokument entfernt
  (`tt.js`); die App nutzt nur `fetch()`.
- **Links nach außen**: Nur die drei Quellenangaben (OpenStreetMap, OpenFreeMap, OpenMapTiles) öffnen den Browser, und nur
  nach einem Tipp. So lässt sich nichts über eine Browser-Adresse hinaustragen.
- **Benachrichtigung**: „Beenden“ trägt einen Zufallswert je App-Start; andere Apps können die Zielführung nicht beenden.
- **Webansicht ohne Geräterechte**: kein Datei-, Inhalts-, Standort-, Kamera- oder Mikrofonzugriff, keine neuen Fenster,
  kein Autofill, keine Statistik, kein Safe Browsing über fremde Dienste, Eingaben unter fremden Overlays werden ignoriert.
- **Brücke zur Oberfläche** (`NavNative`): wenige Methoden, alle Eingaben werden in Länge und Form begrenzt; nichts davon
  liest Dateien oder startet fremde Apps mit Daten der Seite.
- **Musiksteuerung im Fahrmodus**: sendet nur Medientasten (zurück, Wiedergabe/Pause, weiter) wie eine Kopfhörertaste.
  Die App liest weder Titel noch Benachrichtigungen und braucht dafür keine Berechtigung.
- **Netz**: kein Klartext, nur Zertifikatsstellen des Systems.
- **Overlays**: Ab Android 12 blendet das System fremde Overlays über der App aus.
- **Alles löschen**: „Alle Daten der App löschen“ entfernt nach Rückfrage im Systemdialog sämtliche App-Daten.
- **Daten**: kein Backup und keine Geräteübertragung; keine Vorschau in der App-Übersicht (ab Android 13);
  optionaler Schutz vor Screenshots.
- **App-Sperre** (optional, ab Android 11): Entsperren mit Fingerabdruck, PIN oder Muster des Geräts beim Öffnen und
  nach mehr als einer Minute im Hintergrund, nie während einer laufenden Zielführung. Ein- und Ausschalten verlangt
  ebenfalls eine Entsperrung.
- **Kennung**: Gerätemodell und Android-Version stehen nicht mehr im User-Agent, der an die Dienste geht.
- **Links von außen** (`geo:`): werden nur angezeigt; Suche und Route starten erst nach einem Tippen.
- **Hintergrunddienst**: läuft nur während einer Zielführung, nicht exportiert; die Benachrichtigung zeigt auf dem
  Sperrbildschirm keinen Inhalt.
- **Build**: nicht debugfähige Release-APK, Android Lint bricht bei Fehlern ab.

### Mini-PC (`web/server.py`)

- Sendet dieselbe Verbindungsregel mit fester Serverliste; eigene Server brauchen `--allow-host NAME` beim Start.
  Der Proxy zur Autobahn-Schnittstelle folgt keinen Weiterleitungen.
- Lauscht nur auf `localhost`, prüft den Host-Header, liefert nur die Dateien der Oberfläche aus und leitet
  ausschließlich drei feste Listen der Autobahn-Schnittstelle weiter.

### Build (`.github/`)

- Actions auf feste Commits gepinnt, Schreibrechte nur in Jobs ohne fremden Code, Dependabot für Aktualisierungen.
- **Prüfsummen**: Gradle selbst (`distributionSha256Sum`) und alle Build-Abhängigkeiten (`gradle/verification-metadata.xml`)
  werden bei jedem Build gegen feste SHA-256-Werte geprüft. Die Werte erzeugt der Workflow „Prüfsummen erzeugen“; sie
  gelten ab dem ersten Abruf als vertrauenswürdig. Nach einer Aktualisierung von Abhängigkeiten muss der Workflow einmal
  von Hand laufen, sonst bricht der Build ab.

## Offen

- Die APK ist ohne hinterlegten Schlüssel bei jedem Build anders signiert; die Herkunft lässt sich dann nur über die
  Prüfsumme im Release prüfen.
- Gespeicherte Orte liegen unverschlüsselt im privaten Speicher der App; es schützt die Geräteverschlüsselung.
- In der Web-Version kann eingeschleuster Code die Seite auf eine fremde Adresse umleiten; die Android-App verhindert das.
- Die Dienste sehen weiterhin IP-Adresse, Kartenausschnitte, Suchbegriffe sowie Start und Ziel.
