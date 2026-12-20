'use strict';
/* ---------- Helfer ---------- */
const $ = id => document.getElementById(id);
const store = {
  get(k, d){ try{ const v = localStorage.getItem('nav.'+k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem('nav.'+k, JSON.stringify(v)); }catch(e){} }
};

/* ---------- Dienste und Optionen (in den Einstellungen änderbar) ---------- */
const DEFAULTS = {
  styleDay:   'https://tiles.openfreemap.org/styles/liberty',   // OSM-Vektorkarten (OpenFreeMap)
  styleNight: 'https://tiles.openfreemap.org/styles/dark',
  routing:    'https://valhalla1.openstreetmap.de',             // Valhalla (FOSSGIS), deutsche Ansagen
  photon:     'https://photon.komoot.io',                       // Photon-Suche
  overpass:   'https://overpass-api.de/api/interpreter',        // Stopps an der Route (nur wenn eingeschaltet)
  dem:        'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'   // Höhenkacheln fürs Relief (nur wenn eingeschaltet)
};
const CFG = {gpsBridge:'gps', traffic:'autobahn', simFactor:3};   // traffic: Weiterleitung der App bzw. von server.py
const okUrl = u => typeof u === 'string' && (/^https:\/\/[^\s]+$/.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s]*)?$/.test(u));
function loadCfg(){ const u = store.get('servers', {}); for(const k in DEFAULTS) CFG[k] = (okUrl(u[k]) ? u[k] : DEFAULTS[k]).replace(/\/+$/, ''); }
loadCfg();
// Nachschlagen nur über eigene Schlüssel einer Tabelle (keine geerbten wie "constructor")
const own = (table, k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(table, k)) ? table[k] : undefined;
const OPT_DEFAULTS = Object.freeze({northUp:false, mapLook:true, limits:true, park:true, speedo:true, zoomBtns:!(navigator.maxTouchPoints > 1), dynamic:true, relief:false, pois:true, poiInfo:false, stops:false, traffic:false, typeahead:false, bias:true, recents:true, secure:false, noHighway:false, noToll:false, noFerry:false});
// Nur bekannte Schalter mit echten Ja/Nein-Werten übernehmen
const OPT = {};
{ const saved = store.get('opt', null); for(const k of Object.keys(OPT_DEFAULTS)) OPT[k] = (saved && typeof saved === 'object' && typeof own(saved, k) === 'boolean') ? saved[k] : OPT_DEFAULTS[k]; }
const APP = window.NavNative || null;   // nur in der Android-App vorhanden


/* ---------- Sicherheit: eine HTML-Senke, ein Netzwerkzugang, strenge Prüfung fremder Daten ---------- */
// Einzige Stelle, an der HTML ins Dokument gelangt (Trusted-Types-Regel "nav", siehe tt.js).
// Aufrufer setzen nur eigene Vorlagen ein; Text aus Diensten oder Eingaben läuft vorher durch esc().
const TT = window.NAV_TT || null;
function html(el, markup){ el.innerHTML = TT ? TT.createHTML(markup) : markup; }
function addHTML(el, markup){ el.insertAdjacentHTML('beforeend', TT ? TT.createHTML(markup) : markup); }
// Einziger Netzwerkzugang für Daten: ohne Cookies und Referrer, mit Zeitlimit und Größengrenze, nur JSON.
async function api(url, o){
  o = o || {};
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), o.timeout || 15000);
  if(o.signal) o.signal.addEventListener('abort', () => ctl.abort());
  try{
    const res = await fetch(url, {method:o.method || 'GET', body:o.body, headers:o.headers, signal:ctl.signal,
      credentials:'omit', referrerPolicy:o.ref ? 'origin' : 'no-referrer', cache:'no-store', mode:o.local ? 'same-origin' : 'cors'});
    if(o.raw) return res;
    const max = o.max || 8e6;
    if((+res.headers.get('content-length') || 0) > max) throw new Error('Antwort zu groß');
    const text = await res.text();
    if(text.length > max) throw new Error('Antwort zu groß');
    let json = null;
    if(text){ try{ json = JSON.parse(text); }catch(e){ if(res.ok) throw new Error('Unerwartete Antwort'); } }   // Fehlerseiten sind oft kein JSON: dann zählt der Status
    return {ok:res.ok, status:res.status, json:(json && typeof json === 'object') ? json : {}};
  }finally{ clearTimeout(timer); }
}
const clip = (v, n) => (typeof v === 'string' || typeof v === 'number') ? String(v).slice(0, n) : '';
const okLat = v => typeof v === 'number' && isFinite(v) && Math.abs(v) <= 90;
const okLon = v => typeof v === 'number' && isFinite(v) && Math.abs(v) <= 180;
const posNum = v => (typeof v === 'number' && isFinite(v) && v >= 0) ? v : 0;
// Auswahl für eigene Symbole und Farben gespeicherter Orte (Farbe 0 = Standard der App)
const PLACE_ICONS = ['star', 'heart', 'home', 'work', 'people', 'pin', 'flag', 'food', 'cafe', 'market', 'bakery', 'fuel', 'charge', 'parking', 'hotel', 'pharmacy', 'school', 'gym', 'tree', 'rest'];
const PLACE_COLORS = [null, '#1767e6', '#0a8f63', '#c2571a', '#d93a40', '#7a4fc9', '#b0408f', '#52607a'];
function paintBadge(elm, color){ if(color > 0 && PLACE_COLORS[color]){ elm.style.setProperty('background', PLACE_COLORS[color]); elm.style.setProperty('color', '#fff'); } }
// Gespeicherte Orte werden beim Lesen geprüft, als kämen sie von außen
function cleanPlace(p){
  if(!p || typeof p !== 'object' || !okLat(p.lat) || !okLon(p.lon)) return null;
  const o = {name:clip(p.name, 120) || 'Ort', sub:clip(p.sub, 200), lat:p.lat, lon:p.lon};
  if(typeof p.t === 'number' && isFinite(p.t)) o.t = p.t;
  if(PLACE_ICONS.includes(p.icon)) o.icon = p.icon;                                   // nur bekannte Symbole und Farben
  if(Number.isInteger(p.color) && p.color > 0 && p.color < PLACE_COLORS.length) o.color = p.color;
  if(p.fav === true) o.fav = true;
  return o;
}
const DAY = 86400000;
function storedList(k){
  const v = store.get(k, []), list = Array.isArray(v) ? v.slice(0, 80).map(cleanPlace).filter(Boolean) : [];
  return k === 'recent' ? list.filter(p => !p.t || Date.now() - p.t < 30*DAY) : list;   // Verlauf läuft nach 30 Tagen ab
}
function storedFav(){ const v = store.get('fav', {}), o = {}; if(v && typeof v === 'object') for(const k of ['home', 'work']){ const p = cleanPlace(v[k]); if(p) o[k] = p; } return o; }
function storedPark(){ const v = store.get('parked', null); return (v && okLat(v.lat) && okLon(v.lon) && Date.now() - posNum(v.t) < 14*DAY) ? {lat:v.lat, lon:v.lon, t:posNum(v.t)} : null; }   // Parkplatz läuft nach 14 Tagen ab

const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rad = d => d * Math.PI / 180;
function dist(a, b){ const x = rad(b.lon-a.lon)*Math.cos(rad((a.lat+b.lat)/2)), y = rad(b.lat-a.lat); return Math.hypot(x,y)*6371000; }
function bearing(a, b){
  const y = Math.sin(rad(b.lon-a.lon))*Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat))*Math.sin(rad(b.lat)) - Math.sin(rad(a.lat))*Math.cos(rad(b.lat))*Math.cos(rad(b.lon-a.lon));
  return (Math.atan2(y,x)*180/Math.PI + 360) % 360;
}
function decode6(str){
  const out = []; let i = 0, lat = 0, lon = 0;
  while(i < str.length){
    for(const k of [0,1]){
      let r = 0, s = 0, b;
      do{ b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; }while(b >= 32);
      const d = (r & 1) ? ~(r >> 1) : (r >> 1);
      if(k === 0) lat += d; else lon += d;
    }
    out.push([lon/1e6, lat/1e6]);
  }
  return out;
}
function encode6(coords){
  let out = '', pl = 0, pn = 0;
  for(const c of coords){
    for(const [v, p] of [[Math.round(c[1]*1e6), pl], [Math.round(c[0]*1e6), pn]]){
      let d = v - p; d = d < 0 ? ~(d << 1) : d << 1;
      while(d >= 0x20){ out += String.fromCharCode((0x20 | (d & 0x1f)) + 63); d >>>= 5; }
      out += String.fromCharCode(d + 63);
    }
    pl = Math.round(c[1]*1e6); pn = Math.round(c[0]*1e6);
  }
  return out;
}
function ago(t){
  const m = Math.max(0, Math.round((Date.now() - t)/60000));
  return m < 2 ? 'gerade eben' : m < 60 ? `vor ${m} min` : m < 1440 ? `vor ${Math.round(m/60)} Std` : `vor ${Math.round(m/1440)} Tagen`;
}
function snap(R, p, from, to){
  let best = null; const k = Math.cos(rad(p.lat));
  for(let i = from; i <= to; i++){
    const a = R.coords[i], b = R.coords[i+1];
    const ax = (a[0]-p.lon)*k, ay = a[1]-p.lat, bx = (b[0]-p.lon)*k, by = b[1]-p.lat;
    const dx = bx-ax, dy = by-ay, l2 = dx*dx+dy*dy;
    let t = l2 ? -(ax*dx+ay*dy)/l2 : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax+t*dx, ay+t*dy)*111195;
    if(!best || d < best.d) best = {i, t, d, lon: a[0]+t*(b[0]-a[0]), lat: a[1]+t*(b[1]-a[1])};
  }
  return best;
}
function fmtDist(m){
  if(m < 15) return 'Jetzt';
  if(m < 1000){ const s = m < 100 ? 10 : 50; return Math.max(s, Math.round(m/s)*s) + ' m'; }
  const km = m/1000; return (km < 10 ? km.toFixed(1).replace('.', ',') : Math.round(km)) + ' km';
}
function fmtDur(s){ const m = Math.max(1, Math.round(s/60)); return m < 60 ? m + ' min' : Math.floor(m/60) + ' h ' + (m%60) + ' min'; }
function fmtClock(s){ return new Date(Date.now()+s*1000).toLocaleTimeString('de-DE', {hour:'2-digit', minute:'2-digit'}); }
function spoken(m){
  if(m < 1000) return fmtDist(m).replace(' m', ' Metern');
  const km = Math.round(m/100)/10; return km === 1 ? 'einem Kilometer' : String(km).replace('.', ',') + ' Kilometern';
}

/* ---------- Abbiegesymbole (Valhalla-Manövertypen) ---------- */
const ARROWS = {
  straight:'<path d="M24 42V10"/><path d="M14 20l10-10 10 10"/>',
  slight:  '<path d="M20 42V28l12-12"/><path d="M20 16h12v12"/>',
  turn:    '<path d="M16 42V24a6 6 0 0 1 6-6h14"/><path d="M28 10l8 8-8 8"/>',
  sharp:   '<path d="M18 42V14l14 14"/><path d="M32 16v12H20"/>',
  uturn:   '<path d="M32 42V20a8 8 0 0 0-16 0v12"/><path d="M8 24l8 8 8-8"/>',
  merge:   '<path d="M24 42V10"/><path d="M14 20l10-10 10 10"/><path d="M10 42c0-9 14-9 14-18"/>',
  round:   '<circle cx="24" cy="21" r="9"/><path d="M24 42V30"/>',
  dest:    '<path d="M24 43s13-12 13-23a13 13 0 1 0-26 0c0 11 13 23 13 23z"/><circle cx="24" cy="20" r="4.5"/>'
};
function manKind(t){
  if(t >= 4 && t <= 6) return ['dest', 1];
  if(t === 26 || t === 27) return ['round', 1];
  if([9,18,20,23].includes(t)) return ['slight', 1];
  if([16,19,21,24].includes(t)) return ['slight', -1];
  if(t === 10) return ['turn', 1];   if(t === 15) return ['turn', -1];
  if(t === 11) return ['sharp', 1];  if(t === 14) return ['sharp', -1];
  if(t === 13) return ['uturn', 1];  if(t === 12) return ['uturn', -1];
  if(t === 25 || t === 37) return ['merge', 1]; if(t === 38) return ['merge', -1];
  return ['straight', 1];
}
function manSvg(m){
  const [k, dir] = manKind(m.type);
  const exit = parseInt(m.exit, 10) || 0;   // Zahl erzwingen: der Wert kommt vom Routing-Server
  const n = k === 'round' && exit ? `<text x="24" y="26" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none">${exit}</text>` : '';
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><g ${dir < 0 ? 'transform="translate(48,0) scale(-1,1)"' : ''} fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">${ARROWS[k]}</g>${n}</svg>`;
}

/* ---------- Zustand ---------- */
const S = {
  pos:null, heading:0, speed:0, dest:null, route:null, nav:false, follow:true, sim:null,
  voice: store.get('voice', true) !== false, kbd: store.get('kbd', false) === true,
  fixAt:0, manual:false, via:[], addVia:false, routes:[], routeIdx:0, altGeo:null, mode: ['auto', 'light', 'dark'].includes(store.get('mode', 'auto')) ? store.get('mode', 'auto') : 'auto', theme:'dark', travel: ['auto', 'offroad', 'foot'].includes(store.get('travel', 'auto')) ? store.get('travel', 'auto') : 'auto', along:0, resume:null, snapIdx:0, off:0, lastReroute:0, pick:null, gpsOk:false
};

/* ---------- Erscheinungsbild: folgt dem System, Farben auf Wunsch aus der Material-You-Palette ---------- */
let PAL = null;   // Tonpalette des Systems (Android 12+), von der App geliefert
try{ const c = APP && APP.colors(); if(c) PAL = JSON.parse(c); }catch(e){}
const darkQuery = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
const systemDark = () => APP ? APP.isDark() : !!(darkQuery && darkQuery.matches);
const dynamic = () => !!(PAL && OPT.dynamic);
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const TOKENS = ['bg', 'panel', 'raise', 'line', 'text', 'muted', 'accent', 'accent-deep', 'on-accent', 'on-deep', 'container', 'on-container', 'tertiary', 'on-tertiary'];
function applyColors(){
  const st = document.documentElement.style, p = PAL;
  TOKENS.forEach(k => st.removeProperty('--' + k));
  if(!dynamic()) return;
  // Material-3-Rollen aus den Tonstufen: Primary, On-Primary, Container, Surface, On-Surface, Outline
  const t = S.theme === 'dark'
    ? {bg:p.n1_900, panel:rgba(p.n1_800, .94), raise:rgba(p.n1_100, .08), line:rgba(p.n2_400, .3), text:p.n1_100, muted:p.n2_200,
       accent:p.a1_200, 'accent-deep':p.a1_700, 'on-accent':p.a1_800, 'on-deep':p.a1_100,
       container:p.a1_700, 'on-container':p.a1_100, tertiary:p.a3_700 || p.a1_800, 'on-tertiary':p.a3_100 || p.a1_100}
    : {bg:p.n1_50, panel:rgba(p.n1_10, .95), raise:rgba(p.n1_900, .06), line:rgba(p.n2_400, .35), text:p.n1_900, muted:p.n2_700,
       accent:p.a1_600, 'accent-deep':p.a1_700, 'on-accent':p.a1_0, 'on-deep':p.a1_0,
       container:p.a1_100, 'on-container':p.a1_800, tertiary:p.a3_100 || p.a1_100, 'on-tertiary':p.a3_800 || p.a1_800};
  for(const k in t) st.setProperty('--' + k, t[k]);
}
function routeColors(){
  if(!dynamic()) return ['#4a94ff', '#0c3a94'];
  return S.theme === 'dark' ? [PAL.a1_200, PAL.a1_700] : [PAL.a1_600, PAL.a1_800];
}
function resolveTheme(){ return S.mode === 'auto' ? (systemDark() ? 'dark' : 'light') : S.mode; }
S.theme = resolveTheme();
document.documentElement.dataset.theme = S.theme;
applyColors();

let map, puck, pin, toastT, nightOk = null;
function toast(msg, ms = 3500){ const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms); }
function say(text){
  if(!S.voice || !text) return;
  S.spokeAt = Date.now();
  if(APP){ APP.speak(text); return; }   // Android-App: Sprachausgabe des Geräts
  if(!('speechSynthesis' in window)) return;
  try{ const u = new SpeechSynthesisUtterance(text); u.lang = 'de-DE'; speechSynthesis.cancel(); speechSynthesis.speak(u); }catch(e){}
}

/* ---------- Karte ---------- */
// Eigene Kartenoptik: Stil laden, prüfen und umfärben (maptheme.js). Gelingt das nicht, gilt der Originalstil.
let styleCache = null;
function absoluteStyle(st){
  const ok = u => typeof u !== 'string' || /^https:\/\//.test(u);
  if(!ok(st.glyphs) || (typeof st.sprite === 'string' && !ok(st.sprite))) return false;
  if(Array.isArray(st.sprite) && st.sprite.some(x => !x || !ok(x.url))) return false;
  for(const k in (st.sources || {})){ const s = st.sources[k] || {}; if(!ok(s.url) || (Array.isArray(s.tiles) && s.tiles.some(u => !ok(u)))) return false; }
  return true;
}
async function themedStyle(theme){
  if(!OPT.mapLook || !window.navMapTheme) return null;
  try{
    if(!styleCache || styleCache.url !== CFG.styleDay){
      const r = await api(CFG.styleDay, {max:4e6});
      if(!r.ok || !Array.isArray(r.json.layers) || r.json.layers.length > 500 || !absoluteStyle(r.json)) return null;
      styleCache = {url:CFG.styleDay, json:r.json};
    }
    const st = window.navMapTheme(styleCache.json, theme === 'dark');
    return st !== styleCache.json ? st : null;
  }catch(e){ return null; }
}
async function styleFor(theme){
  const themed = await themedStyle(theme);
  if(themed) return themed;
  if(theme === 'light') return CFG.styleDay;
  if(nightOk === null){ try{ nightOk = (await api(CFG.styleNight, {raw:true})).ok; }catch(e){ nightOk = false; } }
  return nightOk ? CFG.styleNight : CFG.styleDay;
}
function routeGeo(coords){ return {type:'Feature', geometry:{type:'LineString', coordinates: coords || []}}; }
function addRouteLayers(){
  if(map.getSource('route')) return;
  map.addSource('route', {type:'geojson', data: routeGeo(S.route && S.route.coords)});
  map.addSource('route-alt', {type:'geojson', data: S.altGeo || {type:'FeatureCollection', features:[]}});
  const first = (map.getStyle().layers.find(l => l.type === 'symbol') || {}).id;
  const lay = {'line-cap':'round', 'line-join':'round'};
  // Sanfter Schein unter der Route und Richtungspfeile darauf
  if(!map.hasImage('nav-chev')){
    const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
    x.strokeStyle = '#fff'; x.lineWidth = 5; x.lineCap = 'round'; x.lineJoin = 'round'; x.beginPath(); x.moveTo(11, 7); x.lineTo(21, 16); x.lineTo(11, 25); x.stroke();
    map.addImage('nav-chev', x.getImageData(0, 0, 32, 32), {pixelRatio:2});
  }
  map.addLayer({id:'route-glow', type:'line', source:'route', layout:lay, paint:{'line-color':routeColors()[0], 'line-opacity':.28, 'line-blur':8, 'line-width':['interpolate',['linear'],['zoom'],6,10,18,40]}}, first);
  map.addLayer({id:'route-alt', type:'line', source:'route-alt', layout:lay, paint:{'line-color':S.theme === 'dark' ? '#7f8aa0' : '#8a94a6', 'line-opacity':.85, 'line-width':['interpolate',['linear'],['zoom'],6,3,18,14]}}, first);
  map.addLayer({id:'route-case', type:'line', source:'route', layout:lay, paint:{'line-color':routeColors()[1], 'line-width':['interpolate',['linear'],['zoom'],6,5,18,24]}}, first);
  map.addLayer({id:'route-line', type:'line', source:'route', layout:lay, paint:{'line-color':routeColors()[0], 'line-width':['interpolate',['linear'],['zoom'],6,3,18,16]}}, first);
  map.addLayer({id:'route-arrows', type:'symbol', source:'route', minzoom:12, layout:{'symbol-placement':'line', 'symbol-spacing':90, 'icon-image':'nav-chev',
    'icon-size':['interpolate',['linear'],['zoom'],12,0.55,18,1], 'icon-allow-overlap':true, 'icon-ignore-placement':true}, paint:{'icon-opacity':.9}}, first);
}
// Geländerelief: Schattierung aus Höhenkacheln, unter Straßen und Beschriftung (nur wenn eingeschaltet)
function addRelief(){
  if(!map) return;
  let st; try{ st = map.getStyle(); }catch(e){ return; }
  if(!st) return;
  if(map.getLayer('nav-relief')) map.removeLayer('nav-relief');
  if(map.getSource('nav-dem')) map.removeSource('nav-dem');
  if(!OPT.relief || !/\{z\}.*\{x\}.*\{y\}/.test(CFG.dem)) return;
  map.addSource('nav-dem', {type:'raster-dem', tiles:[CFG.dem], tileSize:256, maxzoom:15, encoding:'terrarium',
    attribution:'Höhendaten: Mapzen/Tilezen, AWS Terrain Tiles'});
  const dark = S.theme === 'dark';
  const before = (st.layers.find(l => /^(transportation|building|aeroway)/.test(l['source-layer'] || '')) || st.layers.find(l => l.type === 'symbol') || {}).id;
  map.addLayer({id:'nav-relief', type:'hillshade', source:'nav-dem',
    paint:{'hillshade-exaggeration':dark ? 0.45 : 0.3, 'hillshade-shadow-color':dark ? '#000000' : '#3a4a3f',
      'hillshade-highlight-color':dark ? '#5a6a82' : '#ffffff', 'hillshade-accent-color':dark ? '#000000' : '#56624b'}}, before);
}
function setAltLines(){
  S.altGeo = {type:'FeatureCollection', features:S.nav ? [] : S.routes.map((r, i) => i === S.routeIdx ? null :
    {type:'Feature', properties:{i}, geometry:{type:'LineString', coordinates:r.coords}}).filter(Boolean)};
  const s = map && map.getSource('route-alt'); if(s) s.setData(S.altGeo);
}
function setRouteLine(coords){ const s = map && map.getSource('route'); if(s) s.setData(routeGeo(coords)); }

async function initMap(){
  if(!window.maplibregl){ toast('Die Kartenbibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen.', 60000); return; }
  let last = store.get('view', null);
  if(!last || !Array.isArray(last.c) || !okLon(last.c[0]) || !okLat(last.c[1]) || typeof last.z !== 'number' || !(last.z >= 0 && last.z <= 22)) last = {c:[10.45, 51.16], z:5.3};
  map = new maplibregl.Map({container:'map', style: await styleFor(S.theme), center:last.c, zoom:last.z, attributionControl:false, maxPitch:65});
  map.on('style.load', () => { addRelief(); addRouteLayers(); addPoiLayers(); });
  map.on('dragstart', () => {
    S.follow = false; $('locate').classList.remove('on');
    // Während der Fahrt springt die Karte nach 10 Sekunden von selbst zurück
    clearTimeout(S.refollow);
    if(S.nav) S.refollow = setTimeout(() => { if(S.nav && !S.follow) $('locate').click(); }, 10000);
  });
  map.on('moveend', () => { if(!S.nav) store.set('view', {c: map.getCenter().toArray(), z: map.getZoom()}); });
  map.on('click', e => {
    if(S.nav) return;
    if(S.routes.length > 1 && map.getLayer('route-alt')){   // Tipp auf eine graue Linie wählt diese Route
      const alt = map.queryRenderedFeatures([[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]], {layers:['route-alt']});
      if(alt.length){ pickRoute(alt[0].properties.i); return; }
    }
    const f = (S.route && !S.addVia) ? null : poiAt(e.point);   // Geschäft, Restaurant usw. direkt aus den Kartendaten
    if(f){ const p = poiPlace(f); openPick({lat:p.lat, lng:p.lon}, {name:p.name, sub:p.sub, stay:true, poi:true}); }
    else openPick(e.lngLat);
  });

  const pe = document.createElement('div'); pe.className = 'puck';
  html(pe, '<svg viewBox="0 0 46 46"><circle cx="23" cy="23" r="21" fill="#fff"/><circle class="pk" cx="23" cy="23" r="17"/><path class="pa" d="M23 11l8 20-8-5-8 5z"/></svg>');
  puck = new maplibregl.Marker({element:pe, rotationAlignment:'map', pitchAlignment:'map'});
  const de = document.createElement('div'); de.className = 'pin';
  html(de, '<svg viewBox="0 0 48 48"><path d="M24 45s14-13 14-25a14 14 0 1 0-28 0c0 12 14 25 14 25z" fill="currentColor" stroke="#fff" stroke-width="2.5"/><circle cx="24" cy="20" r="5" fill="#fff"/></svg>');
  pin = new maplibregl.Marker({element:de, anchor:'bottom'});
  startGps();
}

/* ---------- Standort ---------- */
let anim = null, shown = null;
function movePuck(p, hd){
  if(!shown){ shown = {lon:p.lon, lat:p.lat, hd}; puck.setLngLat([p.lon,p.lat]).setRotation(hd).addTo(map); return; }
  const from = {...shown}, t0 = performance.now(); let dh = ((hd - from.hd + 540) % 360) - 180;
  if(dist(from, p) > 500){ shown = {lon:p.lon, lat:p.lat, hd}; puck.setLngLat([p.lon,p.lat]).setRotation(hd); return; }
  cancelAnimationFrame(anim);
  (function step(now){
    const t = Math.min(1, (now - t0)/1000);
    shown = {lon: from.lon+(p.lon-from.lon)*t, lat: from.lat+(p.lat-from.lat)*t, hd: from.hd+dh*t};
    puck.setLngLat([shown.lon, shown.lat]).setRotation(shown.hd);
    if(t < 1) anim = requestAnimationFrame(step);
  })(t0);
}
function camera(p, hd){
  if(!S.follow) return;
  if(S.nav){
    const v = S.speed, z = S.travel === 'foot' ? 18 : v < 8 ? 17.2 : v < 17 ? 16.6 : v < 28 ? 15.8 : 15.2;
    // Fahrtrichtung oben und geneigt, oder Norden oben und flach
    const north = OPT.northUp, h = map.getContainer().clientHeight;
    map.easeTo({center:[p.lon,p.lat], bearing:north ? 0 : hd, pitch:north ? 0 : 58, zoom:north ? z - 0.6 : z, duration:1000, easing:t => t,
      padding:{top:Math.round(h*(north ? .12 : .38)), bottom:0, left:0, right:0}});
  }else{
    map.easeTo({center:[p.lon,p.lat], duration:900, easing:t => t});
  }
}
// Hinweis-Chip nur, wenn etwas nicht stimmt: kein Standort, Demo oder von Hand gesetzt
// Ränder um Kameraaussparung und abgerundete Ecken: die App meldet sie, die Oberfläche rückt ihre Flächen entsprechend
window.navInsets = function(json){
  try{
    const v = typeof json === 'string' ? JSON.parse(json) : json, st = document.documentElement.style;
    for(const [k, name] of [['t', '--sat'], ['l', '--sal'], ['r', '--sar'], ['b', '--sab']]){
      const n = +v[k]; if(isFinite(n) && n >= 0 && n < 200) st.setProperty(name, Math.round(n) + 'px');
    }
    if(map) map.resize();
  }catch(e){}
};
if(APP && APP.insets) window.navInsets(APP.insets());
if(APP && APP.barStyle) APP.barStyle(S.theme === 'dark');
// Verbindung und erster Start
function syncOnline(){ $('offline').hidden = navigator.onLine !== false; }
addEventListener('online', syncOnline); addEventListener('offline', syncOnline); syncOnline();
$('welcomeOk').onclick = () => { $('welcome').hidden = true; store.set('tip', true); };
const GPS_OFF = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l6.5 16-6.5-3.6-6.5 3.6zM4 4l16 16"/></svg>';
function showSpeed(){
  const on = OPT.speedo && (S.nav || S.speed*3.6 >= 5);
  $('speed').hidden = !on; document.body.classList.toggle('driving', on);
}
// Ein Fix vom Empfänger. Einzelne Aussetzer sind normal, deshalb warnt erst der Wächter unten nach 20 Sekunden.
function gotFix(f){
  S.fixAt = Date.now(); S.manual = false;
  if(S.sim) return;
  setGps('ok', ''); onFix(f);
}
const bootAt = Date.now();
setInterval(() => {
  if(S.sim || S.manual) return;
  if(Date.now() - (S.fixAt || bootAt) > 20000) setGps('', '');
}, 2000);
function setGps(cls, label){
  const g = $('gps'); g.className = cls; g.hidden = cls === 'ok';
  if(cls === 'sim') g.textContent = label; else html(g, GPS_OFF);
}
$('gps').onclick = () => toast($('gps').className === 'sim' ? 'Der Standort kommt gerade nicht vom GPS.' : 'Noch kein Standort. Im Freien kann das eine Minute dauern. Ohne GPS: Karte antippen und „Standort hier setzen“ wählen.', 6000);

function onFix(f){
  if(!map) return;
  const prev = S.pos, now = Date.now(), first = !prev;
  let hd = f.heading;
  if((hd == null || isNaN(hd)) && prev && dist(prev, f) > 3) hd = bearing(prev, f);
  let sp = f.speed;
  if(sp == null || isNaN(sp)) sp = prev ? dist(prev, f) / Math.max(.2, (now - prev.t)/1000) : 0;
  if(hd != null && !isNaN(hd) && (sp > 0.8 || f.sim)) S.heading = hd;
  S.speed = sp;
  S.pos = {lat:f.lat, lon:f.lon, t:now, acc:f.acc || 0};
  let show = S.pos, shd = S.heading;
  if(S.nav && S.route){ const g = guide(); if(g){ show = g; shd = g.hd; } }
  if(!map) return;
  movePuck(show, shd);
  showSpeed();
  $('spd').textContent = Math.round(S.speed*3.6);
  if(first && !S.nav){ S.follow = true; $('locate').classList.add('on'); map.jumpTo({center:[f.lon,f.lat], zoom:Math.max(map.getZoom(), 14.5)}); }
  else camera(show, shd);
}

const GPS = {mode:'', polls:0, ok:0, fails:0, lastStatus:0};   // für die Diagnose
function startBridge(){
  GPS.mode = 'Brücke';
  let lastT = null, busy = false;
  setInterval(async () => {
    if(busy) return;            // nie mehrere Abfragen gleichzeitig
    busy = true; GPS.polls++;
    try{
      const r = await api(CFG.gpsBridge, {raw:true, local:true, timeout:4000});
      GPS.lastStatus = r.status;
      if(r.status !== 200) return;
      const j = await r.json(), age = +j.age || 0;
      if(!okLat(j.lat) || !okLon(j.lon)) return;
      GPS.ok++;
      if(age > 4000) return;                                   // zu alt, um als aktuelle Position zu gelten
      if(j.t != null && j.t === lastT) S.fixAt = Math.max(S.fixAt, Date.now() - age);   // derselbe Fix wie eben
      else { lastT = j.t; gotFix(j); }
    }catch(e){ GPS.fails++; }
    finally{ busy = false; }
  }, 1000);
}
async function startGps(){
  // In der Android-App kommt der Standort immer über die Brücke der App. Früher entschied darüber ein einziger Test
  // beim Start; kam dessen Antwort zu spät, blieb der Standort für die ganze Sitzung aus.
  if(APP){ startBridge(); return; }
  // Mini-PC: server.py mit gpsd, mehrere Versuche; sonst der Standort des Browsers
  if(location.protocol.startsWith('http')){
    for(let i = 0; i < 3; i++){
      try{
        const r = await api(CFG.gpsBridge, {raw:true, local:true, timeout:4000});
        if(r.headers.get('X-Nav-GPS')){ startBridge(); return; }
        break;   // Server antwortet, bietet aber keine Brücke
      }catch(e){ await new Promise(r => setTimeout(r, 1500)); }
    }
  }
  if(!navigator.geolocation){ toast('Kein GPS verfügbar. Tippe auf die Karte, um deinen Standort zu setzen.', 6000); return; }
  GPS.mode = 'Browser';
  let warned = false;
  navigator.geolocation.watchPosition(p => {
    GPS.ok++;
    gotFix({lat:p.coords.latitude, lon:p.coords.longitude, speed:p.coords.speed, heading:p.coords.heading, acc:p.coords.accuracy});
  }, () => {
    GPS.fails++;
    if(!warned){ warned = true; toast('Kein GPS-Signal. Tippe auf die Karte, um deinen Standort zu setzen.', 6000); }
  }, {enableHighAccuracy:true, maximumAge:1000, timeout:15000});
}

/* ---------- Suche ---------- */
let searchT, searchAbort;
function placeFrom(f){
  // Treffer des Suchdienstes: Koordinaten und Texte prüfen, bevor sie irgendwo landen
  const p = f && f.properties, g = f && f.geometry && f.geometry.coordinates;
  if(!p || typeof p !== 'object' || !Array.isArray(g) || !okLon(g[0]) || !okLat(g[1])) return null;
  const t = k => clip(p[k], 80), street = [t('street'), t('housenumber')].filter(Boolean).join(' ');
  const name = t('name') || street || t('city') || 'Ort';
  const sub = [t('name') ? street : '', [t('postcode'), t('city') || t('county')].filter(Boolean).join(' '), t('country')].filter(Boolean).join(', ');
  return {name, sub, lat:g[1], lon:g[0]};
}
function renderResults(list, cap){
  const ul = $('results'); ul._items = list;
  html(ul, (cap && list.length ? `<li class="cap">${cap}</li>` : '') +
    list.map((r, i) => `<li><button data-i="${i}"><b>${esc(r.name)}</b><small>${esc(r.sub || '')}</small></button></li>`).join(''));
}
function showRecents(){
  const fav = storedFav(), places = storedList('places');
  const favs = ['home', 'work'].filter(k => fav[k]).map(k => ({...fav[k], name:(k === 'home' ? 'Zuhause' : 'Arbeit'), sub:[fav[k].name, fav[k].sub].filter(Boolean).join(', '), del:'f:' + k}));
  const parked = storedPark();
  if(parked) favs.push({name:'Geparktes Auto', sub:'Abgestellt ' + ago(parked.t), lat:parked.lat, lon:parked.lon, fav:true, park:true, del:'k:park'});
  const saved = places.map((p, i) => ({...p, fav:true, del:'p:' + i}));
  const rec = OPT.recents ? storedList('recent') : [], list = [...favs, ...saved, ...rec], ul = $('results'); ul._items = list;
  const chips = '<li class="chips">' + CATS.map(c => `<button data-cat="${c[0]}">${iconSvg(c[0])}${c[1]}</button>`).join('') + '</li>';
  const row = (r, i) => `<li${r.del ? ' class="row2"' : ''}><button data-i="${i}"><b>${esc(r.name)}</b><small>${esc(r.sub || '')}</small></button>` +
    (r.del ? `<button class="del" data-del="${r.del}" aria-label="${esc(r.name)} entfernen">✕</button>` : '') + '</li>';
  const part = (cap, items, off) => items.length ? `<li class="cap">${cap}</li>` + items.map((r, i) => row(r, i + off)).join('') : '';
  html(ul, chips + part('Favoriten', favs, 0) + part('Gespeichert', saved, favs.length) + part('Zuletzt', rec, favs.length + saved.length));
}
async function doSearch(q){
  if(searchAbort) searchAbort.abort();
  searchAbort = new AbortController();
  html($('results'), '<li class="cap">Suche läuft …</li>');
  const c = S.pos || (map && {lat:map.getCenter().lat, lon:map.getCenter().lng});
  S.lastSearched = q;
  let url = `${CFG.photon}/api/?q=${encodeURIComponent(q)}&limit=6&lang=de`;
  if(c && OPT.bias) url += `&lat=${c.lat.toFixed(1)}&lon=${c.lon.toFixed(1)}`;   // nur grob gerundet
  try{
    const j = (await api(url, {signal:searchAbort.signal, max:2e6})).json;
    const list = (Array.isArray(j.features) ? j.features.slice(0, 20) : []).map(placeFrom).filter(Boolean);
    const ref = S.pos;   // Entfernung dazuschreiben, wenn der Standort bekannt ist
    if(list.length) renderResults(list.map(p => ({name:p.name, sub:[p.sub, ref ? fmtDist(dist(ref, p)) : ''].filter(Boolean).join(' · '), base:p}))); else html($('results'), '<li class="cap">Nichts gefunden</li>');
  }catch(e){ if(e.name !== 'AbortError') html($('results'), '<li class="cap">Suche nicht erreichbar</li>'); }
}
function onQuery(){
  const q = $('q').value.trim(); $('qClear').hidden = !$('q').value; $('qSearch').hidden = q.length < 2;
  clearTimeout(searchT);
  if(q.length < 3){ showRecents(); return; }
  if(OPT.typeahead) searchT = setTimeout(() => doSearch(q), 300);
  else if(S.lastSearched !== q) html($('results'), '');
}
function closeSearch(){ $('qSearch').hidden = true; html($('results'), ''); $('q').blur(); $('osk').hidden = true; }
$('q').addEventListener('input', onQuery);
$('q').addEventListener('focus', () => { $('pick').hidden = true; if(S.kbd) $('osk').hidden = false; onQuery(); });
function submitSearch(){
  const q = $('q').value.trim(), b = $('results').querySelector('button');
  if(q.length < 2){ $('q').focus(); return; }
  if(S.lastSearched === q && b) b.click(); else { clearTimeout(searchT); doSearch(q); }
}
$('q').addEventListener('keydown', e => { if(e.key === 'Enter') submitSearch(); });
$('qGo').onclick = submitSearch;
$('qSearch').onclick = submitSearch;
$('qClear').onclick = () => { $('q').value = ''; onQuery(); $('q').focus(); };
$('results').addEventListener('click', e => {
  const b = e.target.closest('button'); if(!b) return;
  if(b.dataset.cat){ nearby(b.dataset.cat); return; }
  if(b.dataset.del){
    const [kind, key] = b.dataset.del.split(':');
    if(kind === 'k') store.set('parked', null);
    else if(kind === 'f'){ const fav = storedFav(); delete fav[key]; store.set('fav', fav); }
    else { const pl = storedList('places'); pl.splice(+key, 1); store.set('places', pl); }
    showRecents(); renderPlaces(); return;
  }
  if(b.dataset.more){ $('q').value = b.dataset.more; $('qClear').hidden = false; doSearch(b.dataset.more); return; }
  const d0 = $('results')._items[+b.dataset.i]; if(!d0) return; const d = d0.base || d0;
  if(d.park && !S.addVia){ S.travel = 'foot'; store.set('travel', 'foot'); }   // zum Auto geht es zu Fuß
  $('q').value = d.name; $('qClear').hidden = false; closeSearch(); chooseDest(d);
});

/* ---------- Orte in der Nähe: Geschäfte, Restaurants usw. aus den bereits geladenen Kartendaten ---------- */
const CATS = [
  ['fuel', 'Tanken', ['fuel'], 'Tankstelle'], ['charge', 'Laden', ['charging_station'], 'Ladestation'], ['parking', 'Parken', ['parking'], 'Parkplatz'],
  ['food', 'Essen', ['restaurant', 'fast_food', 'food_court'], 'Restaurant'], ['cafe', 'Café', ['cafe', 'ice_cream'], 'Café'],
  ['market', 'Supermarkt', ['supermarket', 'convenience', 'grocery'], 'Supermarkt'], ['bakery', 'Bäckerei', ['bakery'], 'Bäckerei'],
  ['pharmacy', 'Apotheke', ['pharmacy'], 'Apotheke'], ['atm', 'Geld', ['atm', 'bank'], 'Geldautomat'], ['wc', 'WC', ['toilets'], 'Toilette'],
  ['hotel', 'Hotel', ['hotel', 'motel', 'guest_house', 'hostel', 'lodging'], 'Hotel']
];
const POI_DE = {fuel:'Tankstelle', charging_station:'Ladestation', parking:'Parkplatz', restaurant:'Restaurant', fast_food:'Imbiss', food_court:'Imbiss',
  cafe:'Café', ice_cream:'Eisdiele', supermarket:'Supermarkt', convenience:'Kiosk', grocery:'Lebensmittel', bakery:'Bäckerei', butcher:'Metzgerei',
  pharmacy:'Apotheke', atm:'Geldautomat', bank:'Bank', toilets:'WC', hotel:'Hotel', motel:'Motel', guest_house:'Pension', hostel:'Hostel', lodging:'Unterkunft',
  bar:'Bar', pub:'Kneipe', beer:'Kneipe', biergarten:'Biergarten', hospital:'Krankenhaus', doctors:'Arztpraxis', dentist:'Zahnarzt', post:'Post', post_office:'Post',
  police:'Polizei', school:'Schule', college:'Hochschule', library:'Bibliothek', cinema:'Kino', theatre:'Theater', museum:'Museum', attraction:'Sehenswürdigkeit',
  park:'Park', playground:'Spielplatz', shop:'Geschäft', clothing_store:'Bekleidung', clothes:'Bekleidung', hardware:'Baumarkt', doityourself:'Baumarkt',
  car:'Autohaus', car_repair:'Werkstatt', car_wash:'Waschanlage', hairdresser:'Friseur', bus:'Bushaltestelle', railway:'Bahnhof', station:'Bahnhof',
  place_of_worship:'Kirche', stadium:'Stadion', swimming:'Schwimmbad', campsite:'Campingplatz', laundry:'Wäscherei', town_hall:'Rathaus'};
function poiSource(){ try{ const s = map.getStyle().sources; return Object.keys(s).find(k => s[k].type === 'vector'); }catch(e){ return null; } }
function poiPlace(f){
  const p = f.properties || {}, c = f.geometry.coordinates;
  const label = own(POI_DE, p.subclass) || own(POI_DE, p.class) || (clip(p.subclass, 40) || clip(p.class, 40) || 'Ort').replace(/_/g, ' ');
  return {name:clip(p.name, 120) || clip(p['name:latin'], 120) || label, sub:label, lat:c[1], lon:c[0]};
}
function poiAt(pt){
  try{
    return map.queryRenderedFeatures([[pt.x - 14, pt.y - 14], [pt.x + 14, pt.y + 14]])
      .find(f => f.sourceLayer === 'poi' && f.geometry.type === 'Point' && f.properties && (f.properties.name || f.layer.id === 'nav-poi-key')) || null;
  }catch(e){ return null; }
}
// Eigene Kartenebene: farbige Plaketten je Art, in beiden Kartenstilen gleich
const POI_STYLE = {fuel:'#1767e6', charge:'#0a8f63', parking:'#3558c0', food:'#d2691e', cafe:'#9c5f2c', market:'#7a4fc9',
  bakery:'#b07a1e', pharmacy:'#d93a40', atm:'#3f7d3a', wc:'#52607a', hotel:'#b0408f', other:'#6b7890'};
// Piktogramme (24er Raster, Linienstil) für Kartenplaketten, Marker und Schnellsuche
const ICONS = {
  fuel:'M5 20V6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v14M4 20h11M7.5 8h4v3h-4zM14 10h1.5a2 2 0 0 1 2 2v4.2a1.6 1.6 0 0 0 3.2 0V9.2L18 6.5',
  charge:'M13 3 6.5 13H11l-1 8 6.5-10H12z',
  parking:'M8.5 20V4.5H13a4.5 4.5 0 0 1 0 9H8.5',
  food:'M7 3.5v6.5a2 2 0 0 0 4 0V3.5M9 3.5v17M16.5 20.5v-17c-2 1-3 3.8-3 6.8 0 1.6 1 2.2 3 2.2',
  cafe:'M5 9.5h11v4.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10.5h1.8a2.4 2.4 0 0 1 0 4.8H16M8.5 3.5v2.5M12.5 3.5v2.5',
  market:'M3 4.5h2.4l2.2 9.5h9.8l1.9-6.5H6.6M9.5 19h.01M16.5 19h.01',
  bakery:'M5 18v-5.5A4.5 4.5 0 0 1 9.5 7h5a4.5 4.5 0 0 1 4.5 5.5V18zM10 7.2v4M14 7.2v4',
  pharmacy:'M12 5v14M5 12h14',
  atm:'M17 6.8a6.3 6.3 0 1 0 0 10.4M5 10.5h8M5 13.5h7',
  hotel:'M3.5 18.5v-13M3.5 14.5h17v4M20.5 14.5v-2a3 3 0 0 0-3-3H11v5M7.2 11.3h.01',
  rest:'M5 10h14M8.5 10l-3 9M15.5 10l3 9M4 14.5h16',
  star:'M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z',
  heart:'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  people:'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19.5a5.5 5.5 0 0 1 11 0M16 11.2a2.6 2.6 0 1 0 0-5.2M17 14.2a4.8 4.8 0 0 1 3.5 4.8',
  pin:'M12 21s6.5-6 6.5-11a6.5 6.5 0 1 0-13 0c0 5 6.5 11 6.5 11zM12 12.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z',
  flag:'M6 21V4M6 5h11l-2.2 3.5L17 12H6',
  school:'M3 9.5 12 5l9 4.5-9 4.5zM7 11.8V16c1.5 1.3 3.2 2 5 2s3.5-.7 5-2v-4.2',
  gym:'M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10',
  tree:'M12 21v-6M12 3.5 6.5 11h3L6 15.5h12L14.5 11h3z',
  home:'M4 11l8-7 8 7M6.5 9.5V20h11V9.5M10 20v-5.5h4V20',
  work:'M4 8h16v11H4zM9 8V5.5h6V8M4 13h16',
  warning:'M12 4.5 3.5 19.5h17zM12 10.5v4.5M12 17.4h.01',
  closure:'M6 12h12'
};
const iconSvg = k => own(ICONS, k) ? `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${own(ICONS, k)}"/></svg>` : '';
function poiImage(color, key){
  const c = document.createElement('canvas'); c.width = c.height = 44;
  const x = c.getContext('2d'), small = key === 'other';
  x.beginPath(); x.arc(22, 22, small ? 9 : 19, 0, 7); x.fillStyle = color; x.fill(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke();
  if(own(ICONS, key)){
    x.translate(10, 10); x.lineWidth = 2.3; x.lineCap = 'round'; x.lineJoin = 'round'; x.stroke(new Path2D(own(ICONS, key)));
  }else if(!small){
    x.fillStyle = '#fff'; x.font = '700 15px Barlow, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('WC', 22, 23);
  }
  return x.getImageData(0, 0, 44, 44);
}
function addPoiLayers(){
  let st; try{ st = map.getStyle(); }catch(e){ return; }
  const src = poiSource();
  if(!src || !st) return;
  const font = (st.layers.find(l => l.type === 'symbol' && l.layout && l.layout['text-font']) || {layout:{}}).layout['text-font'];
  if(!map.getLayer('nav-poi') && font){
    for(const k in POI_STYLE) if(!map.hasImage('poi-' + k)) map.addImage('poi-' + k, poiImage(POI_STYLE[k], k), {pixelRatio:2});
    const test = vals => ['any', ['in', ['coalesce', ['get', 'subclass'], ''], ['literal', vals]], ['in', ['coalesce', ['get', 'class'], ''], ['literal', vals]]];
    const icon = ['case']; CATS.forEach(c => icon.push(test(c[2]), 'poi-' + c[0])); icon.push('poi-other');
    const key = ['any', test(CATS[0][2]), test(CATS[1][2]), test(CATS[2][2])];   // Tanken, Laden, Parken schon früher zeigen
    const dark = S.theme === 'dark';
    const layer = (id, minzoom, filter) => ({id, type:'symbol', source:src, 'source-layer':'poi', minzoom, filter,
      layout:{'icon-image':icon, 'icon-padding':3, 'text-field':['step', ['zoom'], '', 15, ['coalesce', ['get', 'name'], '']], 'text-font':font, 'text-size':12,
        'text-anchor':'top', 'text-offset':[0, 1.1], 'text-optional':true, 'symbol-sort-key':['coalesce', ['get', 'rank'], 99]},
      paint:{'text-color':dark ? '#c4cede' : '#3f4a5a', 'text-halo-color':dark ? '#0e1420' : '#ffffff', 'text-halo-width':1.5}});
    map.addLayer(layer('nav-poi-key', 13, key));
    const any = ['any'].concat(CATS.map(c => test(c[2])));
    map.addLayer(layer('nav-poi', 15, ['all', ['!', key], any, ['has', 'name']]));
    // Übrige Orte ohne Punkt: nur der Name, erst nah herangezoomt und zurückhaltend
    const plain = layer('nav-poi-text', 16, ['all', ['!', any], ['has', 'name']]);
    delete plain.layout['icon-image']; delete plain.layout['icon-padding']; delete plain.layout['text-optional'];
    plain.layout['text-field'] = ['coalesce', ['get', 'name'], '']; plain.layout['text-anchor'] = 'center'; plain.layout['text-offset'] = [0, 0];
    plain.layout['text-size'] = 11.5; plain.layout['text-padding'] = 6; plain.paint['text-color'] = dark ? '#8f9bb0' : '#667286';
    map.addLayer(plain);
  }
  applyPois();
}
// Eigene Ebene an: die Orte des Kartenstils ausblenden, damit nichts doppelt erscheint
function applyPois(){
  let st; try{ st = map.getStyle(); }catch(e){ return; }
  const mine = !!map.getLayer('nav-poi');
  for(const l of st.layers){
    if(l['source-layer'] !== 'poi') continue;
    const own = l.id.indexOf('nav-poi') === 0;
    map.setLayoutProperty(l.id, 'visibility', (own ? OPT.pois : (!OPT.pois || !mine)) ? 'visible' : 'none');
  }
}
async function nearby(cat){
  const c = CATS.find(x => x[0] === cat), src = map && poiSource(), ul = $('results');
  $('q').blur(); $('osk').hidden = true;
  if(!c || !src){ html(ul, '<li class="cap">Die Karte ist noch nicht geladen</li>'); return; }
  ul._items = []; html(ul, '<li class="cap">Suche im Kartenausschnitt …</li>');
  // Orte stecken erst ab Zoom 14 vollständig in den Kartendaten
  if(map.getZoom() < 14){
    S.follow = false; $('locate').classList.remove('on');
    map.jumpTo({center: S.pos ? [S.pos.lon, S.pos.lat] : map.getCenter(), zoom:14, pitch:0, bearing:0});
    await new Promise(r => { const t = setTimeout(r, 7000); map.once('idle', () => { clearTimeout(t); r(); }); });
  }else if(!map.areTilesLoaded()){
    await new Promise(r => { const t = setTimeout(r, 7000); map.once('idle', () => { clearTimeout(t); r(); }); });
  }
  let feats = []; try{ feats = map.querySourceFeatures(src, {sourceLayer:'poi'}); }catch(e){}
  const ref = S.pos || {lat:map.getCenter().lat, lon:map.getCenter().lng}, seen = new Set(), list = [];
  for(const f of feats){
    const p = f.properties || {};
    if(!f.geometry || f.geometry.type !== 'Point' || !(c[2].includes(p.subclass) || c[2].includes(p.class))) continue;
    const pl = poiPlace(f), key = pl.name + pl.lat.toFixed(4) + pl.lon.toFixed(4);
    if(seen.has(key)) continue;
    seen.add(key); list.push({...pl, d:dist(ref, pl)});
  }
  list.sort((a, b) => a.d - b.d);
  const top = list.slice(0, 12).map(p => ({name:p.name, sub:p.sub + ' · ' + fmtDist(p.d), base:{name:p.name, sub:p.sub, lat:p.lat, lon:p.lon}}));
  if(top.length) renderResults(top, c[1] + ' im Kartenausschnitt'); else html(ul, `<li class="cap">Im Kartenausschnitt nichts gefunden</li>`);
  addHTML(ul, `<li><button class="more" data-more="${esc(c[3])}">Weiter entfernt suchen (über den Suchdienst)</button></li>`);
}

/* Bildschirmtastatur für Touch-Displays ohne Tastatur */
(function buildOsk(){
  const rows = ['1234567890ß', 'qwertzuiopü', 'asdfghjklöä', 'yxcvbnm-.'];
  html($('osk'), rows.map(r => '<div>' + [...r].map(c => `<button data-k="${c}">${c}</button>`).join('') + '</div>').join('') +
    '<div><button class="w" data-k="go">Suchen</button><button class="sp" data-k=" ">Leerzeichen</button><button class="w" data-k="back">⌫</button></div>');
  $('osk').addEventListener('pointerdown', e => {
    const b = e.target.closest('button'); if(!b) return; e.preventDefault();
    const k = b.dataset.k, q = $('q');
    if(k === 'go'){ submitSearch(); return; }
    q.value = k === 'back' ? q.value.slice(0, -1) : q.value + k;
    onQuery();
  });
})();
function applyKbd(){ $('oKbd').setAttribute('aria-checked', S.kbd); $('q').setAttribute('inputmode', S.kbd ? 'none' : 'search'); if(!S.kbd) $('osk').hidden = true; }
$('oKbd').onclick = () => { S.kbd = !S.kbd; store.set('kbd', S.kbd); applyKbd(); };
applyKbd();
function applyZoomBtns(){ document.body.classList.toggle('nozoom', !OPT.zoomBtns); }
applyZoomBtns();

/* ---------- Ziel wählen & Route ---------- */
async function openPick(ll, ext){
  if(!map) return;
  closeSearch(); if(S.route && !S.addVia){ if(!ext) return; clearRoute(); }
  $('pickGo').textContent = S.addVia ? 'Als Zwischenziel' : 'Route hierhin';
  S.pick = {name:(ext && ext.name) || 'Markierter Ort', sub:(ext && ext.sub) || ll.lat.toFixed(5) + ', ' + ll.lng.toFixed(5), lat:ll.lat, lon:ll.lng};
  pin.setLngLat([ll.lng, ll.lat]).addTo(map);
  $('pickName').textContent = S.pick.name; $('pickSub').textContent = S.pick.sub; $('pick').hidden = false;
  $('pickHere').hidden = S.gpsOk;
  showPoiInfo(ext && ext.poi ? S.pick : null);
  if(ext && ext.stay) return;   // Ort aus den Kartendaten: Name ist schon bekannt, keine Abfrage
  if(ext){ S.follow = false; $('locate').classList.remove('on'); map.easeTo({center:[ll.lng, ll.lat], zoom:Math.max(map.getZoom(), 14)}); return; }   // von außen: keine Adressabfrage
  const mine = S.pick;
  try{
    const j = (await api(`${CFG.photon}/reverse?lat=${ll.lat}&lon=${ll.lng}&lang=de`, {max:1e6})).json;
    const p = Array.isArray(j.features) && j.features[0] ? placeFrom(j.features[0]) : null;
    if(p && S.pick === mine){ mine.name = p.name; mine.sub = p.sub;
      $('pickName').textContent = p.name; $('pickSub').textContent = p.sub;
    }
  }catch(e){}
}

/* ---------- Details zu einem Ort (Öffnungszeiten, Adresse, Ausstattung): nur auf Wunsch, über Overpass ---------- */
const POIINFO = {cache:new Map(), until:0};
const NOMINATIM = 'https://nominatim.openstreetmap.org';   // nur als Ersatz für Ortsdetails, wenn Overpass ausfällt
const YESNO = {yes:'ja', no:'nein', limited:'eingeschränkt', only:'ausschließlich', designated:'ja', customers:'nur für Kunden', private:'privat', permissive:'geduldet', wlan:'WLAN', free:'kostenlos'};
const yn = v => own(YESNO, v) || clip(v, 60).replace(/_/g, ' ');
const FUELS = {diesel:'Diesel', octane_95:'Super 95', octane_98:'Super 98', octane_100:'Super 100', e10:'E10', e85:'E85', lpg:'Autogas', cng:'Erdgas', adblue:'AdBlue', HGV_diesel:'Lkw-Diesel', h2:'Wasserstoff'};
const SOCKETS = {type2:'Typ 2', type2_combo:'CCS', type2_cable:'Typ 2 (Kabel)', chademo:'CHAdeMO', schuko:'Schuko', tesla_supercharger:'Tesla', type1:'Typ 1', type1_combo:'CCS Typ 1', cee_blue:'CEE blau', cee_red_16a:'CEE rot 16 A'};
function hoursDe(v){
  v = clip(v, 220); if(v === '24/7') return 'durchgehend geöffnet';
  const d = {Mo:'Mo', Tu:'Di', We:'Mi', Th:'Do', Fr:'Fr', Sa:'Sa', Su:'So', PH:'Feiertag', SH:'Schulferien', off:'geschlossen', closed:'geschlossen'};
  return v.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|SH|off|closed)\b/g, m => d[m]).replace(/;\s*/g, '\n');
}
// Aus den Angaben eines OSM-Objekts werden nur bekannte Felder übernommen, gekürzt und als reiner Text
function poiFacts(t){
  const out = [], add = (k, v) => { v = clip(v, 220).trim(); if(v && out.length < 14) out.push([k, v]); };
  const street = [clip(t['addr:street'], 80), clip(t['addr:housenumber'], 12)].filter(Boolean).join(' ');
  const city = [clip(t['addr:postcode'], 12), clip(t['addr:city'], 60)].filter(Boolean).join(' ');
  add('Adresse', [street, city].filter(Boolean).join(', '));
  if(t.opening_hours) add('Geöffnet', hoursDe(t.opening_hours));
  add('Telefon', t.phone || t['contact:phone']);
  const web = clip(t.website || t['contact:website'], 200).match(/^https?:\/\/([a-z0-9.-]{3,80})/i);
  if(web) add('Website', web[1].replace(/^www\./, ''));
  if(t.cuisine) add('Küche', clip(t.cuisine, 120).replace(/_/g, ' ').replace(/;/g, ', '));
  const diet = ['vegetarian', 'vegan', 'gluten_free', 'halal'].filter(k => /^(yes|only)$/.test(t['diet:' + k])).map(k => ({vegetarian:'vegetarisch', vegan:'vegan', gluten_free:'glutenfrei', halal:'halal'}[k]));
  if(diet.length) add('Angebot', diet.join(', '));
  const serve = [['takeaway', 'zum Mitnehmen'], ['delivery', 'Lieferung'], ['outdoor_seating', 'Außenplätze'], ['drive_through', 'Drive-in']].filter(x => /^(yes|only)$/.test(t[x[0]])).map(x => x[1]);
  if(serve.length) add('Service', serve.join(', '));
  const fuels = Object.keys(FUELS).filter(k => t['fuel:' + k] === 'yes').map(k => FUELS[k]);
  if(fuels.length) add('Kraftstoffe', fuels.join(', '));
  const socks = Object.keys(SOCKETS).filter(k => t['socket:' + k] && t['socket:' + k] !== 'no').map(k => {
    const n = parseInt(t['socket:' + k], 10), kw = clip(t['socket:' + k + ':output'], 12);
    return SOCKETS[k] + (n > 0 && n < 200 ? ' ×' + n : '') + (/^[0-9.,]+ ?kW$/i.test(kw) ? ' (' + kw + ')' : '');
  });
  if(socks.length) add('Anschlüsse', socks.join(', '));
  if(/^[0-9]{1,5}$/.test(t.capacity)) add('Plätze', t.capacity);
  if(t.fee) add('Gebühr', yn(t.fee) + (t.charge ? ' · ' + clip(t.charge, 60) : ''));
  if(t.maxstay) add('Höchstdauer', t.maxstay);
  if(t.maxheight) add('Max. Höhe', t.maxheight);
  if(t.access && t.access !== 'yes') add('Zugang', yn(t.access));
  if(t.wheelchair) add('Rollstuhl', yn(t.wheelchair));
  if(t.internet_access && t.internet_access !== 'no') add('Internet', yn(t.internet_access));
  const pay = [['cash', 'bar'], ['debit_cards', 'Girokarte'], ['credit_cards', 'Kreditkarte'], ['contactless', 'kontaktlos']].filter(x => t['payment:' + x[0]] === 'yes').map(x => x[1]);
  if(pay.length) add('Zahlung', pay.join(', '));
  if(/^[1-5]S?$/.test(t.stars)) add('Sterne', t.stars);
  const op = clip(t.operator || t.brand, 80); if(op && op !== clip(t.name, 80)) add('Betreiber', op);
  if(/^-?[0-9]{1,4}(\.[0-9]+)?$/.test(t.ele)) add('Höhe', Math.round(+t.ele) + ' m');
  add('Hinweis', t['description:de'] || t.description);
  return out;
}
function showPoiInfo(place){
  const box = $('pickInfo'); box.textContent = ''; box.hidden = !place;
  if(!place) return;
  const note = (text, btn, fn) => { box.textContent = ''; const p = document.createElement('p'); p.textContent = text; box.append(p);
    if(btn){ const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = btn; b.onclick = fn; box.append(b); } };
  if(!OPT.poiInfo){
    note('', 'Details laden', () => note('Öffnungszeiten, Adresse und Ausstattung kommen von einem weiteren Dienst (Overpass, bei Ausfall die Ortssuche von OpenStreetMap). Dabei wird die Position des angetippten Ortes dorthin gesendet.',
      'Einschalten und laden', () => { OPT.poiInfo = true; store.set('opt', OPT); syncSettings(); showPoiInfo(place); }));
    return;
  }
  const key = place.lat.toFixed(5) + ',' + place.lon.toFixed(5) + '|' + place.name;
  const draw = facts => {
    if(S.pick !== place) return;
    if(!facts.length) return note('Keine weiteren Angaben in OpenStreetMap hinterlegt.');
    box.textContent = ''; const dl = document.createElement('dl');
    for(const [k, v] of facts){ const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; dl.append(dt, dd); }
    box.append(dl);
  };
  if(POIINFO.cache.has(key)) return draw(POIINFO.cache.get(key));
  note('Details werden geladen …');
  const near = (lat, lon) => Math.hypot((lat - place.lat)*111320, (lon - place.lon)*111320*Math.cos(place.lat*Math.PI/180));
  const want = place.name.toLowerCase();
  // Erster Weg: Overpass
  const viaOverpass = async () => {
    const a = `(around:35,${place.lat.toFixed(5)},${place.lon.toFixed(5)})`;
    const q = `[out:json][timeout:10];nwr${a}[~"^(amenity|shop|tourism|leisure|office|craft|healthcare|highway|railway|historic|man_made)$"~"."];out tags center 25;`;
    const res = await api(CFG.overpass, {ref:true, timeout:14000, max:1e6, headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:'data=' + encodeURIComponent(q), method:'POST'});
    if(!res.ok){
      if(res.status === 429 || res.status === 406 || res.status >= 500) POIINFO.until = Date.now() + 30000;   // Betreiber verlangt eine Pause
      throw new Error('Antwort ' + res.status);
    }
    const els = (Array.isArray(res.json.elements) ? res.json.elements.slice(0, 25) : []).filter(e => e && e.tags && typeof e.tags === 'object');
    let best = null, bestD = 1e9;
    for(const e of els){
      const lat = parseFloat(e.lat != null ? e.lat : e.center && e.center.lat), lon = parseFloat(e.lon != null ? e.lon : e.center && e.center.lon);
      if(!okLat(lat) || !okLon(lon)) continue;
      const d = near(lat, lon) - (clip(e.tags.name, 120).toLowerCase() === want ? 1000 : 0);
      if(d < bestD){ bestD = d; best = e; }
    }
    // Ohne passenden Namen nur übernehmen, wenn das Objekt praktisch an derselben Stelle liegt
    return best && bestD < 12 ? poiFacts(best.tags) : [];
  };
  // Ersatz, wenn Overpass nicht antwortet: die Ortssuche von OpenStreetMap selbst (Nominatim)
  const viaOsm = async () => {
    const res = await api(`${NOMINATIM}/reverse?format=jsonv2&lat=${place.lat.toFixed(5)}&lon=${place.lon.toFixed(5)}&zoom=18&layer=poi&extratags=1&addressdetails=1&accept-language=de`, {ref:true, timeout:12000, max:3e5});
    if(!res.ok) throw new Error('Antwort ' + res.status);
    const j = res.json, lat = parseFloat(j.lat), lon = parseFloat(j.lon);
    if(!okLat(lat) || !okLon(lon)) return [];
    if(clip(j.name, 120).toLowerCase() !== want && near(lat, lon) > 12) return [];
    const ad = (j.address && typeof j.address === 'object') ? j.address : {}, t = {};
    if(j.extratags && typeof j.extratags === 'object') for(const k of Object.keys(j.extratags).slice(0, 80)) if(typeof j.extratags[k] === 'string') t[k] = j.extratags[k];
    t.name = clip(j.name, 120); t['addr:street'] = clip(ad.road, 80); t['addr:housenumber'] = clip(ad.house_number, 12); t['addr:postcode'] = clip(ad.postcode, 12);
    t['addr:city'] = clip(ad.city || ad.town || ad.village || ad.municipality, 60);
    return poiFacts(t);
  };
  (async () => {
    let facts = null, why = '';
    if(POIINFO.until <= Date.now()){ try{ facts = await viaOverpass(); }catch(e){ why = e && e.message; } }
    if(facts === null){
      try{ facts = await viaOsm(); }
      catch(e){
        const m = e && e.message, text = /^Antwort \d{3}$/.test(m) ? m : (e && e.name === 'AbortError') ? 'keine Antwort' : !navigator.onLine ? 'keine Internetverbindung' : 'Dienst nicht erreichbar';
        if(S.pick === place) note(`Details konnten nicht geladen werden (${text}).`, 'Erneut versuchen', () => showPoiInfo(place));
        return;
      }
    }
    if(POIINFO.cache.size > 60) POIINFO.cache.clear();
    POIINFO.cache.set(key, facts); draw(facts);
  })();
}
$('pickX').onclick = () => { $('pick').hidden = true; pin.remove(); };
$('pickGo').onclick = () => { $('pick').hidden = true; chooseDest(S.pick); };
$('pickHere').onclick = () => { $('pick').hidden = true; pin.remove(); S.manual = true; setGps('sim', 'MANUELL'); onFix({lat:S.pick.lat, lon:S.pick.lon, speed:0, heading:null}); };

// Route aus einer Valhalla-Antwort. Mehrere Abschnitte (Zwischenziele) werden zu einer durchgehenden Strecke verbunden.
function buildRoute(trip){
  const bad = () => { throw new Error('Unerwartete Antwort des Routing-Dienstes'); };
  if(!trip || typeof trip !== 'object' || !Array.isArray(trip.legs) || !trip.legs.length || trip.legs.length > 8) bad();
  const coords = [], man = [], names = [], viaIdx = [];
  trip.legs.forEach((leg, li) => {
    if(!leg || typeof leg.shape !== 'string' || leg.shape.length > 6e6 || !Array.isArray(leg.maneuvers) || leg.maneuvers.length > 8000) bad();
    const c = decode6(leg.shape), off = coords.length ? coords.length - 1 : 0, more = li < trip.legs.length - 1;
    if(c.length < 2 || coords.length + c.length > 600000 || c.some(p => !okLon(p[0]) || !okLat(p[1]))) bad();
    const idx = v => Math.max(0, Math.min(c.length - 1, v | 0)) + off;
    for(let i = coords.length ? 1 : 0; i < c.length; i++) coords.push(c[i]);
    for(const m of leg.maneuvers){
      if(!m || typeof m !== 'object') bad();
      for(const list of [m.street_names, m.begin_street_names]) if(Array.isArray(list)) list.slice(0, 8).forEach(n => names.push(clip(n, 60)));
      const type = (m.type | 0), via = more && type >= 4 && type <= 6;
      man.push({type, text:via ? 'Zwischenziel' + (S.via[li] ? ': ' + S.via[li].name : '') : clip(m.instruction, 240), alert:clip(m.verbal_transition_alert_instruction, 240),
        pre:via ? 'Sie haben ein Zwischenziel erreicht.' : clip(m.verbal_pre_transition_instruction, 300),
        begin:idx(m.begin_shape_index), end:idx(m.end_shape_index), time:posNum(m.time), len:posNum(m.length), exit:(m.roundabout_exit_count | 0)});
    }
    if(!man.length) bad();
    if(more) viaIdx.push(coords.length - 1);
  });
  const cum = [0];
  for(let i = 1; i < coords.length; i++) cum.push(cum[i-1] + dist({lon:coords[i-1][0], lat:coords[i-1][1]}, {lon:coords[i][0], lat:coords[i][1]}));
  // Autobahnen auf der Route (z. B. "A 9") für die optionalen Meldungen
  const roads = [...new Set(names.map(n => /^A\s?(\d{1,3})$/.exec(String(n).trim())).filter(Boolean).map(x => 'A' + x[1]))];
  const suf = new Array(man.length + 1).fill(0);
  for(let i = man.length - 1; i >= 0; i--) suf[i] = suf[i+1] + man[i].time;
  return {coords, cum, man, suf, roads, viaAt:viaIdx.map(i => cum[i]), shape:encode6(coords), travel:S.travel, ele:null, alts:[],
    total:cum[cum.length-1], time:posNum(trip.summary && trip.summary.time)};
}
async function fetchRoute(from, to, heading, alts){
  const start = {lat:from.lat, lon:from.lon};
  if(heading != null) start.heading = Math.round(heading);
  const opts = {};
  if(OPT.noFerry) opts.use_ferry = 0;
  if(S.travel !== 'foot'){
    if(OPT.noHighway) opts.use_highways = 0;
    if(OPT.noToll) opts.use_tolls = 0;
    if(S.travel === 'offroad') opts.use_tracks = 1;   // Feld- und Waldwege einbeziehen
  }
  const costing = S.travel === 'foot' ? 'pedestrian' : 'auto';
  const body = {locations:[start, ...S.via.map(v => ({lat:v.lat, lon:v.lon})), {lat:to.lat, lon:to.lon}], costing, units:'kilometers', language:'de-DE'};
  if(Object.keys(opts).length) body.costing_options = {[costing]: opts};
  if(alts && !S.via.length) body.alternates = 2;   // Auswahl nur ohne Zwischenziele
  const res = await api(CFG.routing + '/route?json=' + encodeURIComponent(JSON.stringify(body)), {max:4e7, timeout:25000}), j = res.json;
  if(!res.ok || !j.trip) throw new Error(clip(j.error, 140) || 'Keine Route');
  const R = buildRoute(j.trip);
  if(alts) R.alts = (Array.isArray(j.alternates) ? j.alternates.slice(0, 3) : []).map(a => { try{ return a && a.trip ? buildRoute(a.trip) : null; }catch(e){ return null; } }).filter(Boolean);
  return R;
}
async function chooseDest(d){
  // Im Modus „Zwischenziel hinzufügen“ wird der gewählte Ort vor das Ziel gesetzt
  if(S.addVia && S.dest){
    S.addVia = false;
    if(S.via.length < 5) S.via.push({name:d.name, sub:d.sub || '', lat:d.lat, lon:d.lon}); else toast('Mehr als fünf Zwischenziele gehen nicht.');
    d = S.dest;
  }
  S.addVia = false; S.dest = d;
  if(OPT.recents && !d.fav) store.set('recent', [{name:d.name, sub:d.sub || '', lat:d.lat, lon:d.lon, t:Date.now()}, ...storedList('recent').filter(r => r.name !== d.name || r.sub !== d.sub)].slice(0, 6));
  pin.setLngLat([d.lon, d.lat]).addTo(map);
  $('dName').textContent = d.name; $('dSub').textContent = d.sub || '';
  $('fDur').textContent = $('fDist').textContent = $('fEta').textContent = '–';
  renderEle(null); syncTravel(); renderVia(); $('routeOpts').hidden = true;
  $('routeFail').hidden = true; $('sheetFacts').hidden = false; $('goBtn').disabled = true; $('tLine').hidden = true;
  $('sheet').hidden = false; $('sheet').classList.toggle('withspeed', !$('speed').hidden);
  if(!S.pos){
    map.flyTo({center:[d.lon, d.lat], zoom:14});
    toast('Noch kein Standort. Tippe auf die Karte und wähle „Standort hier setzen“.', 6000);
    $('sheet').hidden = true; S.dest = null; S.pendingDest = d; return;
  }
  try{
    const R = await fetchRoute(S.pos, d, null, true);
    S.routes = [R, ...R.alts]; pickRoute(0, true);
  }catch(e){
    // Ziel und Zwischenziele bleiben stehen, damit ein zweiter Versuch genügt
    S.route = null; S.routes = []; setRouteLine([]); setAltLines();
    $('sheetFacts').hidden = true; $('routeFail').hidden = false;
    $('failText').textContent = navigator.onLine === false ? 'Keine Internetverbindung. Die Route konnte nicht berechnet werden.'
      : 'Die Route konnte nicht berechnet werden' + (e && e.message ? ' (' + clip(e.message, 100) + ')' : '') + '.';
  }
}
$('retryBtn').onclick = () => { if(S.dest) chooseDest(S.dest); };
$('moreBtn').onclick = () => { const open = $('sheetMore').hidden; $('sheetMore').hidden = !open; $('moreBtn').setAttribute('aria-expanded', open); $('moreBtn').textContent = open ? 'Weniger' : 'Mehr'; };
// Eine der berechneten Routen wählen: Linie, Zahlen, Höhenprofil und Meldungen folgen
function pickRoute(i, fit){
  const R = S.routes[i]; if(!R || S.nav) return;
  S.route = R; S.routeIdx = i; $('goBtn').disabled = false;
  setRouteLine(R.coords); setAltLines();
  $('fDur').textContent = fmtDur(R.time); $('fDist').textContent = fmtDist(R.total); $('fEta').textContent = fmtClock(R.time);
  const box = $('routeOpts'); box.hidden = S.routes.length < 2;
  html(box, S.routes.map((r, k) => `<button role="radio" data-r="${k}" aria-checked="${k === i}">${fmtDur(r.time)} · ${fmtDist(r.total)}</button>`).join(''));
  if(fit){
    const b = new maplibregl.LngLatBounds(R.coords[0], R.coords[0]);
    S.routes.forEach(r => r.coords.forEach(c => b.extend(c)));
    S.follow = false; $('locate').classList.remove('on');
    map.fitBounds(b, {padding:{top:110, bottom:230, left:60, right:100}, pitch:0, bearing:0, duration:900});
  }
  loadTraffic(); loadElevation(R);
}
$('routeOpts').addEventListener('click', e => { const b = e.target.closest('button'); if(b) pickRoute(+b.dataset.r); });

// Zwischenziele: Liste in der Routenübersicht und nummerierte Marker
let viaMarkers = [];
function renderVia(){
  html($('viaList'), S.via.map((v, i) => `<li class="row2"><button data-i="${i}" disabled><b>${i + 1}. ${esc(v.name)}</b><small>Zwischenziel</small></button>` +
    (S.nav ? '' : `<button class="del" data-via="${i}" aria-label="Zwischenziel entfernen">✕</button>`) + '</li>').join(''));
  viaMarkers.forEach(m => m.remove()); viaMarkers = [];
  if(!map) return;
  S.via.forEach((v, i) => {
    const el = document.createElement('div'); el.className = 'pm via'; el.textContent = i + 1;
    viaMarkers.push(new maplibregl.Marker({element:el}).setLngLat([v.lon, v.lat]).addTo(map));
  });
}
$('viaList').addEventListener('click', e => {
  const b = e.target.closest('button[data-via]'); if(!b || S.nav) return;
  S.via.splice(+b.dataset.via, 1); if(S.dest) chooseDest(S.dest);
});
$('viaAdd').onclick = () => {
  if(!S.dest) return;
  S.addVia = true; $('sheet').hidden = true; $('q').value = ''; $('qClear').hidden = true;
  toast('Zwischenziel suchen oder auf der Karte antippen.', 5000);
};
function clearRoute(){
  clearTraffic();
  S.route = null; S.dest = null; S.routes = []; S.via = []; S.addVia = false; setRouteLine([]); setAltLines(); renderVia();
  pin.remove(); $('sheet').hidden = true; $('q').value = ''; $('qClear').hidden = true;
}
$('sheetX').onclick = clearRoute;
$('goBtn').onclick = () => startNav(false);
$('demoBtn').onclick = () => startNav(true);

/* ---------- Zielführung ---------- */
function startNav(demo){
  if(!S.route) return;
  S.nav = true; S.follow = true; S.snapIdx = 0; S.off = 0;
  document.body.classList.add('nav'); $('endBtn').classList.remove('arm'); $('barMore').hidden = true; $('barMain').setAttribute('aria-expanded', 'false');
  $('sheet').hidden = true; $('search').hidden = true; $('banner').hidden = false; $('bar').hidden = false; $('locate').classList.add('on');
  say(S.route.man[0].pre || S.route.man[0].text);
  S.routes = [S.route]; S.routeIdx = 0; setAltLines(); renderVia(); clearLimits();
  if(APP && APP.navStart && !demo) APP.navStart('Zielführung läuft', S.dest ? S.dest.name : '');   // läuft im Hintergrund weiter
  clearStops(); $('stopsBtn').hidden = S.travel === 'foot'; $('fEleBox').hidden = !S.route.ele;
  clearInterval(TRAFFIC.timer); TRAFFIC.timer = setInterval(loadTraffic, 5*60*1000);   // Meldungen während der Fahrt auffrischen
  if(navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { S.wake = l; }).catch(() => {});
  if(demo){
    setGps('sim', 'DEMO');
    S.sim = {along:0, i:0, timer:setInterval(simTick, 1000)}; simTick();
  }else onFix({lat:S.pos.lat, lon:S.pos.lon, speed:S.speed, heading:S.heading, acc:S.pos.acc});
}
function endNav(arrived){
  const wasSim = !!S.sim, at = S.pos, driving = S.travel !== 'foot';
  clearStops(); clearLimits();
  if(APP && APP.navStop) APP.navStop();
  if(S.sim){ clearInterval(S.sim.timer); S.sim = null; setGps(S.manual ? 'sim' : 'ok', 'MANUELL'); }
  S.nav = false; document.body.classList.remove('nav'); clearInterval(TRAFFIC.timer); TRAFFIC.said.clear();
  if(S.wake){ S.wake.release().catch(() => {}); S.wake = null; }
  $('banner').hidden = true; $('bar').hidden = true; $('search').hidden = false;
  clearRoute();
  map.easeTo({pitch:0, bearing:0, zoom:15, padding:{top:0, bottom:0, left:0, right:0}, duration:800});
  // Parkplatz merken: nur bei echter Fahrt mit dem Auto, nur auf diesem Gerät
  const parked = arrived && OPT.park && driving && !wasSim && !S.manual && at;
  if(parked){ store.set('parked', {lat:at.lat, lon:at.lon, t:Date.now()}); renderPlaces(); }
  if(arrived){ toast(parked ? 'Ziel erreicht. Parkplatz gemerkt.' : 'Ziel erreicht'); say('Sie haben Ihr Ziel erreicht.'); }
  showSpeed();
}
window.navEnd = () => { if(S.nav) endNav(false); };   // „Beenden“ in der Benachrichtigung
// Beenden braucht zwei Tipps, damit die Zielführung nicht versehentlich endet
let endArm = null;
$('endBtn').onclick = () => {
  const b = $('endBtn');
  if(b.classList.contains('arm')){ clearTimeout(endArm); b.classList.remove('arm'); endNav(false); return; }
  b.classList.add('arm'); endArm = setTimeout(() => b.classList.remove('arm'), 3500);
};

function guide(){
  const R = S.route, n = R.coords.length - 2;
  let s = snap(R, S.pos, Math.max(0, S.snapIdx - 3), Math.min(n, S.snapIdx + 150));
  if(s.d > 80) s = snap(R, S.pos, 0, n);
  // Abseits der Route? Dann neu berechnen.
  const foot = S.travel === 'foot';
  if(!S.sim && s.d > (foot ? 35 : 60) && S.pos.acc < 60){
    if(++S.off >= 3 && Date.now() - S.lastReroute > 8000){ reroute(); }
    if(S.off >= 3) return null;
  }else S.off = 0;
  S.snapIdx = s.i;
  const along = R.cum[s.i] + s.t*(R.cum[s.i+1] - R.cum[s.i]), rest = R.total - along;
  S.along = along;
  if(rest < (foot ? 15 : 25)){ endNav(true); return null; }

  let k = R.man.findIndex(m => m.begin > s.i); if(k < 0) k = R.man.length - 1;
  const m = R.man[k], dTo = Math.max(0, R.cum[m.begin] - along);
  const cur = R.man[Math.max(0, k-1)], span = R.cum[cur.end] - R.cum[cur.begin];
  const remT = (span > 0 ? Math.max(0, Math.min(1, (R.cum[cur.end] - along)/span)) : 0)*cur.time + R.suf[k];

  // Zwischenziel passiert: aus der Liste nehmen, damit eine Neuberechnung nicht dorthin zurückführt
  if(R.viaAt.length && along > R.viaAt[0] - 30){
    R.viaAt.shift(); const done = S.via.shift(); renderVia();
    if(done) toast('Zwischenziel erreicht: ' + done.name, 4000);
  }
  if(OPT.limits && !foot && along - LIMITS.at > 30000) loadLimits(along);   // alle 30 km die nächsten 40 km
  showLimit(along);

  if(S.manShown !== m){ S.manShown = m; html($('manIcon'), manSvg(m)); $('manText').textContent = m.text;
    if(APP && APP.navUpdate) APP.navUpdate('Ankunft ' + fmtClock(remT), m.text);
    const nx = R.man[k+1]; $('manNext').hidden = !nx || R.cum[nx.begin] - R.cum[m.begin] > 400; if(nx){ html($('nextIcon'), manSvg(nx)); $('nextText').textContent = nx.text; } }
  $('manDist').textContent = fmtDist(dTo);
  $('nEta').textContent = fmtClock(remT); $('nDur').textContent = fmtDur(remT); $('nDist').textContent = fmtDist(rest);

  // Sprachansagen: Vorankündigung und direkt vor dem Manöver
  const v = S.speed, far = foot ? 90 : v > 25 ? 1500 : v > 14 ? 600 : 250, near = foot ? 20 : Math.max(35, v*5);
  if(!m.saidNear && dTo <= near){ m.saidNear = m.saidFar = true; say(m.pre || m.text); }
  else if(!m.saidFar && dTo <= far && dTo > near*1.8){ m.saidFar = true; say('In ' + spoken(dTo) + ': ' + (m.alert || m.text)); }

  if(R.ele) $('nEle').textContent = Math.round(eleAt(R.ele, along)) + ' m';
  if(OPT.stops && !foot && along - STOPS.at > 40000) loadStops(along);   // alle 40 km die nächsten 80 km abfragen

  // Nächste Autobahn-Meldung voraus
  const tr = TRAFFIC.items.find(x => x.along > along + 50), tb = $('manTraffic');
  tb.hidden = !tr;
  if(tr){
    const d = tr.along - along;
    tb.textContent = `${tr.label} in ${fmtDist(d)}: ${tr.title}`; tb.className = tr.kind; TRAFFIC.shown = tr;
    if(d < 5000 && !TRAFFIC.said.has(tr.key)){ TRAFFIC.said.add(tr.key); say(`In ${spoken(d)}: ${tr.label} gemeldet.`); }
  }

  setRouteLine([[s.lon, s.lat], ...R.coords.slice(s.i + 1)]);
  const a = R.coords[s.i], b = R.coords[s.i+1];
  return {lon:s.lon, lat:s.lat, hd: bearing({lon:a[0], lat:a[1]}, {lon:b[0], lat:b[1]})};
}
async function reroute(){
  S.lastReroute = Date.now(); toast('Route wird neu berechnet'); say('Route wird neu berechnet.');
  try{
    const R = await fetchRoute(S.pos, S.dest, S.speed > 2 ? S.heading : null);
    if(!S.nav) return;
    S.route = R; S.snapIdx = 0; S.off = 0; S.manShown = null; setRouteLine(R.coords); loadTraffic(); loadElevation(R); clearStops(); clearLimits();
  }catch(e){ toast('Neuberechnung fehlgeschlagen. Nächster Versuch folgt.'); }
}
function simTick(){
  const R = S.route, sim = S.sim; if(!R || !sim) return;
  while(sim.i < R.coords.length - 2 && R.cum[sim.i+1] < sim.along) sim.i++;
  const m = R.man.find(m => m.end > sim.i) || R.man[R.man.length-1];
  const v = Math.max(4, Math.min(38, m.time > 0 ? m.len*1000/m.time : 10));
  const seg = R.cum[sim.i+1] - R.cum[sim.i], t = seg ? Math.min(1, (sim.along - R.cum[sim.i])/seg) : 0;
  const a = R.coords[sim.i], b = R.coords[sim.i+1];
  sim.along += v*CFG.simFactor;
  onFix({lat:a[1]+t*(b[1]-a[1]), lon:a[0]+t*(b[0]-a[0]), speed:v, heading:bearing({lon:a[0],lat:a[1]}, {lon:b[0],lat:b[1]}), acc:5, sim:true});
}

/* ---------- Werkzeuge ---------- */
$('locate').onclick = () => {
  if(!S.pos){ toast('Noch kein Standort. Tippe auf die Karte, um ihn zu setzen.'); return; }
  S.follow = true; $('locate').classList.add('on');
  if(S.nav) camera(shown || S.pos, shown ? shown.hd : S.heading); else map.easeTo({center:[S.pos.lon, S.pos.lat], zoom:Math.max(map.getZoom(), 15), bearing:0, pitch:0});
};
$('zin').onclick = () => map && map.zoomIn();
$('zout').onclick = () => map && map.zoomOut();
function syncVoice(){
  const b = $('voiceBtn'); b.setAttribute('aria-pressed', S.voice);
  b.setAttribute('aria-label', S.voice ? 'Sprachansagen sind an' : 'Sprachansagen sind aus');
  html(b, '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10v4h3l4 3.5v-11L8 10z"/>' +
    (S.voice ? '<path d="M16 9.2a4 4 0 0 1 0 5.6"/>' : '<path d="M16.5 9.8l4 4.4M20.5 9.8l-4 4.4"/>') + '</svg>');
}
syncVoice();
$('voiceBtn').onclick = () => {
  S.voice = !S.voice; store.set('voice', S.voice); syncVoice();
  toast(S.voice ? 'Sprachansagen an' : 'Sprachansagen aus', 1500);
  if(S.voice) say('Sprachansagen an'); else if(APP) APP.stop(); else if(window.speechSynthesis) speechSynthesis.cancel();
};

/* ---------- Autobahn-Meldungen (nur wenn in den Einstellungen eingeschaltet) ---------- */
const TRAFFIC = {items:[], markers:[], timer:null, said:new Set(), shown:null};
const TKINDS = [['closure', 'Sperrung'], ['warning', 'Verkehrsmeldung'], ['roadworks', 'Baustelle']];
function clearTraffic(){
  TRAFFIC.markers.forEach(m => m.remove()); TRAFFIC.markers = []; TRAFFIC.items = []; TRAFFIC.shown = null;
  if(!S.nav){ clearInterval(TRAFFIC.timer); TRAFFIC.said.clear(); }
  $('tLine').hidden = true; $('manTraffic').hidden = true; $('tinfo').hidden = true;
}
function showTraffic(t){
  $('tiGo').hidden = true;
  $('tiTitle').textContent = t.title; $('tiSub').textContent = [t.label, t.sub].filter(Boolean).join(' · '); $('tiText').textContent = t.text;
  $('tinfo').hidden = false;
}
async function loadTraffic(){
  const R = S.route;
  if(!OPT.traffic || !R || !map || S.travel === 'foot'){ clearTraffic(); return; }
  const found = []; let ok = 0;
  await Promise.all(R.roads.slice(0, 8).flatMap(road => TKINDS.map(async ([kind, label]) => {
    try{
      const res = await api(`${CFG.traffic}/${road}/services/${kind}`, {local:true, max:4e6});
      if(!res.ok || res.json.error) return;
      ok++;
      const list = Array.isArray(res.json[kind]) ? res.json[kind].slice(0, 2000) : [];
      for(const it of list){
        if(!it || it.future === true || it.future === 'true') continue;
        const lat = parseFloat(it.coordinate && it.coordinate.lat), lon = parseFloat(it.coordinate && it.coordinate.long);
        if(!isFinite(lat) || !isFinite(lon)) continue;
        const s = snap(R, {lat, lon}, 0, R.coords.length - 2);
        if(s.d > 250) continue;   // nur Meldungen direkt an der Strecke
        found.push({kind, label, lat, lon, key:String(it.identifier || kind + lat + lon).slice(0, 200),
          along: R.cum[s.i] + s.t*(R.cum[s.i+1] - R.cum[s.i]),
          title: String(it.title || label).slice(0, 120), sub: String(it.subtitle || '').trim().slice(0, 160),
          text: (Array.isArray(it.description) ? it.description.filter(x => typeof x === 'string').join('\n') : '').slice(0, 800)});
      }
    }catch(e){}
  })));
  if(R !== S.route || !OPT.traffic) return;
  clearTraffic();
  const seen = new Set();
  TRAFFIC.items = found.filter(t => !seen.has(t.key) && seen.add(t.key)).sort((a, b) => a.along - b.along).slice(0, 80);
  for(const t of TRAFFIC.items){
    const el = document.createElement('div'); el.className = 'tm ' + t.kind; html(el, iconSvg(t.kind === 'closure' ? 'closure' : 'warning')); el.setAttribute('role', 'button'); el.setAttribute('aria-label', t.label);
    el.addEventListener('click', e => { e.stopPropagation(); showTraffic(t); });
    TRAFFIC.markers.push(new maplibregl.Marker({element:el}).setLngLat([t.lon, t.lat]).addTo(map));
  }
  const n = TRAFFIC.items.length, c = TRAFFIC.items.filter(t => t.kind === 'closure').length, line = $('tLine');
  line.hidden = false;
  line.textContent = !R.roads.length ? 'Keine deutsche Autobahn auf der Strecke, daher keine Meldungen.'
    : !ok ? 'Autobahn-Meldungen sind gerade nicht abrufbar.'
    : !n ? 'Keine Autobahn-Meldungen an der Strecke.'
    : `${n} Autobahn-Meldung${n > 1 ? 'en' : ''} an der Strecke` + (c ? `, davon ${c} Sperrung${c > 1 ? 'en' : ''}` : '') + '. Die Route weicht nicht automatisch aus.';
}
$('tiX').onclick = () => { $('tinfo').hidden = true; };
$('manTraffic').onclick = () => { if(TRAFFIC.shown) showTraffic(TRAFFIC.shown); };

/* ---------- Fortbewegung: Auto, Gelände, zu Fuß ---------- */
function syncTravel(){
  document.querySelectorAll('#travel button').forEach(b => b.setAttribute('aria-checked', b.dataset.travel === S.travel));
  $('modeNote').hidden = S.travel !== 'offroad';
  $('fDurLabel').textContent = S.travel === 'foot' ? 'GEHZEIT' : 'FAHRZEIT';
  $('demoBtn').textContent = S.travel === 'foot' ? 'Demo-Weg' : 'Demo-Fahrt';
}
document.querySelectorAll('#travel button').forEach(b => b.onclick = () => {
  if(S.travel === b.dataset.travel) return;
  S.travel = b.dataset.travel; store.set('travel', S.travel); syncTravel();
  if(S.dest && !S.nav) chooseDest(S.dest);
});
syncTravel();

/* ---------- Höhenprofil (Gelände und zu Fuß), vom Routing-Dienst ---------- */
async function loadElevation(R){
  if(!R || R.travel === 'auto'){ if(R === S.route) renderEle(null); return; }
  try{
    const res = await api(CFG.routing + '/height', {method:'POST', max:4e6, body:JSON.stringify({range:true, shape_format:'polyline6', encoded_polyline:R.shape,
      resample_distance:Math.max(30, Math.round(R.total/400))})});
    const pts = (Array.isArray(res.json.range_height) ? res.json.range_height.slice(0, 5000) : []).filter(p => Array.isArray(p) && isFinite(p[0]) && p[1] != null && isFinite(p[1])).map(p => [+p[0], +p[1]]);
    if(pts.length < 2) throw new Error('leer');
    let up = 0, down = 0, ref = pts[0][1], min = ref, max = ref;
    for(const p of pts){   // 3 m Schwelle gegen Rauschen in den Höhendaten
      const h = p[1];
      if(h - ref >= 3){ up += h - ref; ref = h; } else if(ref - h >= 3){ down += ref - h; ref = h; }
      min = Math.min(min, h); max = Math.max(max, h);
    }
    R.ele = {pts, up, down, min, max};
  }catch(e){ R.ele = null; }
  if(R !== S.route) return;
  renderEle(R.ele, true); $('fEleBox').hidden = !(S.nav && R.ele);
}
function renderEle(e, tried){
  const box = $('eleBox');
  if(!e){ box.hidden = !tried; html($('eleSvg'), ''); $('eleText').textContent = tried ? 'Höhendaten sind für diese Route nicht verfügbar.' : ''; return; }
  const W = 300, H = 56, L = e.pts[e.pts.length-1][0] || 1, span = Math.max(20, e.max - e.min);
  const xy = e.pts.map(p => (p[0]/L*W).toFixed(1) + ',' + (H - 4 - (p[1] - e.min)/span*(H - 8)).toFixed(1));
  html($('eleSvg'), `<path class="ea" d="M0,${H} L${xy.join(' L')} L${W},${H} Z"/><path class="el" d="M${xy.join(' L')}"/>`);
  $('eleText').textContent = `↑ ${Math.round(e.up)} m   ↓ ${Math.round(e.down)} m   ·   ${Math.round(e.min)} bis ${Math.round(e.max)} m Höhe`;
  box.hidden = false;
}
function eleAt(e, along){
  const p = e.pts; let lo = 0, hi = p.length - 1;
  if(along <= p[0][0]) return p[0][1];
  if(along >= p[hi][0]) return p[hi][1];
  while(hi - lo > 1){ const m = (lo + hi) >> 1; if(p[m][0] <= along) lo = m; else hi = m; }
  return p[lo][1] + (p[hi][1] - p[lo][1])*(along - p[lo][0])/((p[hi][0] - p[lo][0]) || 1);
}

/* ---------- Stopps an der Route: Tankstellen, Rastplätze, Ladestationen (nur wenn eingeschaltet) ---------- */
const STOPS = {items:[], markers:[], at:-Infinity, busy:false, failed:false};
const STOP_KINDS = {fuel:['Tankstelle', 'fuel'], charge:['Ladestation', 'charge'], services:['Raststätte', 'food'], rest:['Rastplatz', 'rest']};
function clearStops(){
  STOPS.markers.forEach(m => m.remove()); STOPS.markers = []; STOPS.items = []; STOPS.at = -Infinity; STOPS.failed = false; $('stops').hidden = true;
}
async function loadStops(along){
  const R = S.route;
  if(!OPT.stops || !S.nav || !R || !map || S.travel === 'foot' || STOPS.busy) return;
  STOPS.busy = true; STOPS.at = along;
  try{
    // Verlauf der nächsten 80 km, ein Punkt je rund 800 m, auf etwa 10 m gerundet
    const pts = []; let last = -1e9;
    for(let i = Math.max(0, S.snapIdx); i < R.coords.length && R.cum[i] < along + 80000; i++){
      if(R.cum[i] - last >= 800 || i === R.coords.length - 1){ pts.push(R.coords[i][1].toFixed(4) + ',' + R.coords[i][0].toFixed(4)); last = R.cum[i]; }
    }
    if(!pts.length) return;
    const a = `(around:350,${pts.join(',')})`;
    const q = `[out:json][timeout:20];(nwr[amenity=fuel]${a};nwr[amenity=charging_station]${a};nwr[highway~"^(services|rest_area)$"]${a};);out tags center 150;`;
    const res = await api(CFG.overpass, {method:'POST', ref:true, timeout:25000, max:4e6, headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:'data=' + encodeURIComponent(q)});
    if(!res.ok) throw new Error('status');
    const els = Array.isArray(res.json.elements) ? res.json.elements.slice(0, 400) : [];
    if(R !== S.route || !S.nav) return;
    const seen = new Set(), found = [];
    for(const el of els){
      const t = el.tags || {}, lat = parseFloat(el.lat != null ? el.lat : el.center && el.center.lat), lon = parseFloat(el.lon != null ? el.lon : el.center && el.center.lon);
      if(!isFinite(lat) || !isFinite(lon)) continue;
      const kind = t.amenity === 'fuel' ? 'fuel' : t.amenity === 'charging_station' ? 'charge' : t.highway === 'services' ? 'services' : t.highway === 'rest_area' ? 'rest' : null;
      if(!kind) continue;
      const s = snap(R, {lat, lon}, Math.max(0, S.snapIdx), R.coords.length - 2);
      if(s.d > 450) continue;
      const pos = R.cum[s.i] + s.t*(R.cum[s.i+1] - R.cum[s.i]), name = String(t.name || t.brand || t.operator || STOP_KINDS[kind][0]).slice(0, 80);
      const key = kind + name + Math.round(pos/300);
      if(seen.has(key)) continue;
      seen.add(key); found.push({kind, name, label:STOP_KINDS[kind][0], lat, lon, along:pos});
    }
    STOPS.markers.forEach(m => m.remove()); STOPS.markers = [];
    STOPS.items = found.sort((x, y) => x.along - y.along).slice(0, 60); STOPS.failed = false;
    for(const t of STOPS.items){
      const el = document.createElement('div'); el.className = 'tm stop'; html(el, iconSvg(STOP_KINDS[t.kind][1])); el.setAttribute('role', 'button'); el.setAttribute('aria-label', t.label);
      el.addEventListener('click', e => { e.stopPropagation(); showStop(t); });
      STOPS.markers.push(new maplibregl.Marker({element:el}).setLngLat([t.lon, t.lat]).addTo(map));
    }
  }catch(e){ STOPS.failed = true; }
  finally{ STOPS.busy = false; if(!$('stops').hidden) renderStops(); }
}
function showStop(t){
  $('stops').hidden = true;
  $('tiTitle').textContent = t.name; $('tiSub').textContent = t.label + ' · in ' + fmtDist(Math.max(0, t.along - S.along)); $('tiText').textContent = '';
  $('tiGo').hidden = false; $('tiGo').onclick = () => { $('tinfo').hidden = true; divert(t); };
  $('tinfo').hidden = false;
}
function renderStops(){
  const ul = $('stopList'), note = $('stopsNote'); $('stopsOn').hidden = OPT.stops; html(ul, '');
  if(!OPT.stops){ note.textContent = 'Zeigt Tankstellen, Raststätten, Rastplätze und Ladestationen voraus. Dafür wird der Verlauf der nächsten 80 km deiner Route an einen weiteren Dienst (Overpass) gesendet.'; return; }
  const ahead = STOPS.items.filter(t => t.along > S.along + 100);
  note.textContent = STOPS.busy ? 'Wird geladen …' : STOPS.failed ? 'Die Stopps sind gerade nicht abrufbar.' : ahead.length ? 'Die Seite der Straße ist nicht bekannt.' : 'Auf den nächsten 80 km wurde nichts gefunden.';
  STOPS.shownList = ahead.slice(0, 25);
  html(ul, STOPS.shownList.map((t, i) => `<li><button data-i="${i}"><b>${esc(t.name)}</b><small>${esc(t.label)} · in ${fmtDist(t.along - S.along)}</small></button></li>`).join(''));
}
$('barMain').onclick = () => { const open = $('barMore').hidden; $('barMore').hidden = !open; $('barMain').setAttribute('aria-expanded', open); };
$('stopsBtn').onclick = () => { $('barMore').hidden = true; $('barMain').setAttribute('aria-expanded', 'false'); $('tinfo').hidden = true; renderStops(); $('stops').hidden = false; };
$('stopsX').onclick = () => { $('stops').hidden = true; };
$('stopsOn').onclick = () => { OPT.stops = true; store.set('opt', OPT); loadStops(S.along); renderStops(); };
$('stopList').addEventListener('click', e => { const b = e.target.closest('button'); const t = b && STOPS.shownList[+b.dataset.i]; if(t) showStop(t); });
// Zwischenstopp: dorthin führen und das eigentliche Ziel merken
async function divert(p){
  S.via.unshift({name:p.name, sub:p.label, lat:p.lat, lon:p.lon});
  try{
    const R = await fetchRoute(S.pos, S.dest, S.speed > 2 ? S.heading : null);
    if(!S.nav) return;
    S.route = R; S.snapIdx = 0; S.off = 0; S.manShown = null; S.along = 0; setRouteLine(R.coords);
    if(S.sim){ S.sim.along = 0; S.sim.i = 0; }
    clearStops(); clearLimits(); loadTraffic(); loadElevation(R); renderVia();
    toast('Zwischenstopp: ' + p.name, 2500); say('Route über den Zwischenstopp.');
  }catch(e){ S.via.shift(); toast('Keine Route zum Stopp gefunden.'); }
}

/* ---------- Tempolimit: vom Routing-Dienst, abschnittsweise für die Strecke voraus ---------- */
const LIMITS = {segs:[], at:-Infinity, busy:false};
function clearLimits(){ LIMITS.segs = []; LIMITS.at = -Infinity; $('limit').hidden = true; $('speed').classList.remove('over'); }
async function loadLimits(along){
  const R = S.route;
  if(!OPT.limits || !S.nav || !R || S.travel === 'foot' || LIMITS.busy) return;
  LIMITS.busy = true; LIMITS.at = along;
  try{
    const i0 = Math.max(0, S.snapIdx); let i1 = i0;
    while(i1 < R.coords.length - 1 && R.cum[i1] < along + 40000) i1++;
    if(i1 - i0 < 1) return;
    const res = await api(CFG.routing + '/trace_attributes', {method:'POST', max:8e6, timeout:20000, body:JSON.stringify({encoded_polyline:encode6(R.coords.slice(i0, i1 + 1)),
      shape_format:'polyline6', costing:'auto', shape_match:'walk_or_snap', units:'kilometers',
      filters:{attributes:['edge.speed_limit', 'edge.begin_shape_index', 'edge.end_shape_index', 'shape'], action:'include'}})});
    if(!res.ok) throw new Error('status');
    const j = res.json;
    if(R !== S.route || !S.nav) return;
    const shape = (typeof j.shape === 'string' && j.shape.length < 4e6) ? decode6(j.shape).filter(c => okLon(c[0]) && okLat(c[1])) : R.coords.slice(i0, i1 + 1), segs = [];
    const pos = k => { const c = shape[Math.max(0, Math.min(shape.length - 1, k | 0))]; const s = snap(R, {lat:c[1], lon:c[0]}, i0, Math.min(R.coords.length - 2, i1)); return R.cum[s.i] + s.t*(R.cum[s.i+1] - R.cum[s.i]); };
    if(!shape.length) throw new Error('leer');
    for(const e of (Array.isArray(j.edges) ? j.edges.slice(0, 20000) : [])){
      if(!e || typeof e !== 'object') continue;
      const v = e.speed_limit === 'unlimited' ? -1 : parseInt(e.speed_limit, 10);
      if(!isFinite(v) || v === 0 || v >= 255 || e.begin_shape_index == null || e.end_shape_index == null) continue;
      const a = pos(e.begin_shape_index), b = pos(e.end_shape_index);
      if(b > a) segs.push({a, b, v});
    }
    LIMITS.segs = segs;
  }catch(e){ LIMITS.segs = []; }
  finally{ LIMITS.busy = false; }
}
function showLimit(along){
  const s = OPT.limits ? LIMITS.segs.find(x => along >= x.a && along < x.b) : null, el = $('limit');
  const v = s && s.v > 0 ? s.v : 0;
  el.hidden = !v; if(v) el.textContent = v;
  $('speed').classList.toggle('over', !!v && S.speed*3.6 > v + 3);
}

/* ---------- Kartenausrichtung und Fahrmodus ---------- */
function syncCompass(){
  html($('compassBtn'), OPT.northUp
    ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M9.5 15.5v-7l5 7v-7"/></svg>'
    : '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 6.5l3 8-3-1.8-3 1.8z"/></svg>');
}
syncCompass();
$('compassBtn').onclick = () => {
  OPT.northUp = !OPT.northUp; store.set('opt', OPT); syncCompass();
  toast(OPT.northUp ? 'Norden oben' : 'Fahrtrichtung oben', 1500);
  S.follow = true; $('locate').classList.add('on'); if(S.nav && S.pos) camera(shown || S.pos, shown ? shown.hd : S.heading);
};
// Fahrmodus: feste Leiste unten mit Uhrzeit, Musiksteuerung und Schnellzielen
const CAR = {timer:null};
function syncCar(){
  const fav = storedFav(), d = new Date();
  $('carClock').textContent = d.toLocaleTimeString('de-DE', {hour:'2-digit', minute:'2-digit'});
  html($('carHome'), iconSvg((fav.home && fav.home.icon) || 'home') + '<span>Zuhause</span>');
  html($('carWork'), iconSvg((fav.work && fav.work.icon) || 'work') + '<span>Arbeit</span>');
  $('carHome').classList.toggle('unset', !fav.home); $('carWork').classList.toggle('unset', !fav.work);
  const media = !!(APP && APP.mediaKey) && musicRecent(); $('carMedia').hidden = !media;
  if(media) html($('carPlay'), PLAY_ICON(APP.musicActive()));
}
function setCar(on){
  document.body.classList.toggle('car', on); $('carbar').hidden = !on; store.set('car', on);
  clearInterval(CAR.timer); if(on){ syncCar(); CAR.timer = setInterval(syncCar, 3000); }
  if(map) setTimeout(() => map.resize(), 50);
}
function carGo(k){
  const fav = storedFav();
  if(S.nav){ toast('Erst die laufende Zielführung beenden.'); return; }
  if(!fav[k]){ toast((k === 'home' ? 'Zuhause' : 'Arbeit') + ' ist noch nicht gespeichert. Ziel wählen und „Ort speichern“ tippen.', 5000); return; }
  closeSearch(); if(S.route) clearRoute();
  if(S.travel === 'foot'){ S.travel = 'auto'; store.set('travel', 'auto'); }
  chooseDest({...fav[k], name:k === 'home' ? 'Zuhause' : 'Arbeit', sub:[fav[k].name, fav[k].sub].filter(Boolean).join(', ')});
}
$('carHome').onclick = () => carGo('home');
$('carWork').onclick = () => carGo('work');
$('carExit').onclick = () => setCar(false);
$('carStart').onclick = () => { $('settings').hidden = true; setCar(true); };
const PLAY_ICON = on => '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (on ? 'M8 6v12M16 6v12' : 'M8 5.5v13l11-6.5z') + '"/></svg>';
// Die Musiktasten erscheinen nur, wenn Musik läuft oder in den letzten 10 Minuten lief (damit sich Pausiertes fortsetzen lässt)
const MUSIC = {seen:0};
const musicRecent = () => document.body.classList.contains('music') || Date.now() - MUSIC.seen < 10*60*1000;
function musicTick(){
  if(!APP || !APP.mediaKey) return;
  // Eigene Navi-Ansagen zählen nicht als Musik: kurz nach einer Ansage wird nicht gemessen
  if(Date.now() - (S.spokeAt || 0) > 8000 && APP.musicActive()) MUSIC.seen = Date.now();
  syncMusic();
  if(document.body.classList.contains('car')) $('carMedia').hidden = !musicRecent();
}
setInterval(musicTick, 3000);
function syncMusic(){
  const can = !!(APP && APP.mediaKey) && musicRecent();
  $('musicBtn').hidden = !can;
  if(can) html($('musicPlay'), PLAY_ICON(APP.musicActive()));
}
function mediaPress(which){
  if(!APP || !APP.mediaKey) return;
  const before = APP.musicActive();
  MUSIC.seen = Date.now();   // eine Bedienung hält die Tasten sichtbar
  APP.mediaKey(which);
  setTimeout(() => { syncMusic(); if(document.body.classList.contains('car')) syncCar(); }, 500);
  // Rückmeldung, wenn Wiedergabe/Pause nichts bewirkt hat
  if(which === 'toggle') setTimeout(() => { if(APP.musicActive() === before) toast('Keine Musik-App hat reagiert. Starte die Wiedergabe einmal direkt in der Musik-App.', 5000); }, 1500);
}
$('carMedia').addEventListener('click', e => { const b = e.target.closest('button'); if(b) mediaPress(b.dataset.m); });
// Musik-Taste in der Werkzeugleiste: tauscht die Leiste gegen Zurück, Wiedergabe/Pause, Weiter
$('musicBtn').onclick = () => { syncMusic(); document.body.classList.add('music'); };
$('musicBack').onclick = () => { document.body.classList.remove('music'); };
document.querySelectorAll('#tools .m[data-m]').forEach(b => b.onclick = () => mediaPress(b.dataset.m));
musicTick();
if(store.get('car', false) === true) setCar(true);

/* ---------- Favoriten ---------- *//* ---------- Favoriten ---------- */
// Gespeicherte Orte: Zuhause, Arbeit und eine freie Liste. Alles bleibt auf dem Gerät.
function openSave(p){
  if(!p) return;
  S.saving = {name:p.name, sub:p.sub || '', lat:p.lat, lon:p.lon};
  $('saveName').value = p.name === 'Markierter Ort' ? '' : p.name; $('saveName').placeholder = p.name;
  $('savePanel').hidden = false;
}
function saved(text){ $('savePanel').hidden = true; S.saving = null; renderPlaces(); if(document.body.classList.contains('car')) syncCar(); toast(text, 1800); }
function saveFav(k){
  const p = S.saving; if(!p) return;
  const fav = storedFav(), old = fav[k] || {};
  fav[k] = {name:p.name, sub:p.sub, lat:p.lat, lon:p.lon, fav:true, icon:old.icon, color:old.color}; store.set('fav', fav);
  saved((k === 'home' ? 'Zuhause' : 'Arbeit') + ' gespeichert');
}
$('saveBtn').onclick = () => openSave(S.dest);
$('pickSave').onclick = () => openSave(S.pick);
$('saveHome').onclick = () => saveFav('home');
$('saveWork').onclick = () => saveFav('work');
$('saveX').onclick = () => { $('savePanel').hidden = true; };
$('savePark').onclick = () => { const p = S.saving; if(!p) return; store.set('parked', {lat:p.lat, lon:p.lon, t:Date.now()}); saved('Parkplatz gemerkt'); };
$('saveList').onclick = () => {
  const p = S.saving; if(!p) return;
  const name = ($('saveName').value.trim() || p.name).slice(0, 60);
  const rest = storedList('places').filter(x => dist(x, p) > 15);   // derselbe Punkt wird ersetzt, nicht doppelt gespeichert
  store.set('places', [{name, sub:(p.name === name || p.name === 'Markierter Ort') ? p.sub : [p.name, p.sub].filter(Boolean).join(', '), lat:p.lat, lon:p.lon}, ...rest].slice(0, 60));
  saved('„' + name + '“ gespeichert');
};
// Ordner „Gespeicherte Orte“: ansehen, umbenennen, sortieren, löschen, Route starten
function el(tag, cls, text){ const e = document.createElement(tag); if(cls) e.className = cls; if(text != null) e.textContent = text; return e; }
let pickerFor = null;   // Zeile, deren Symbolauswahl offen ist
function renderFolder(){
  const ul = $('placeList'); ul.textContent = '';
  const fav = storedFav(), parked = storedPark(), places = storedList('places'), rows = [];
  if(fav.home) rows.push({kind:'f', key:'home', icon:fav.home.icon || 'home', color:fav.home.color, style:true, name:'Zuhause', sub:[fav.home.name, fav.home.sub].filter(Boolean).join(', '), p:fav.home});
  if(fav.work) rows.push({kind:'f', key:'work', icon:fav.work.icon || 'work', color:fav.work.color, style:true, name:'Arbeit', sub:[fav.work.name, fav.work.sub].filter(Boolean).join(', '), p:fav.work});
  if(parked) rows.push({kind:'k', icon:'parking', name:'Geparktes Auto', sub:'Abgestellt ' + ago(parked.t), p:{name:'Geparktes Auto', sub:'', lat:parked.lat, lon:parked.lon, fav:true, park:true}});
  places.forEach((p, i) => rows.push({kind:'p', key:i, icon:p.icon || 'star', color:p.color, style:true, name:p.name, sub:p.sub, p:{...p, fav:true}, edit:true}));
  $('placesEmpty').hidden = rows.length > 0;
  for(const r of rows){
    const li = el('li'), head = el('div', 'phead'), ic = el('span', 'pic'), txt = el('div', 'ptxt');
    html(ic, iconSvg(r.icon)); paintBadge(ic, r.color); txt.append(el('b', '', r.name), el('small', '', r.sub || (r.p.lat.toFixed(5) + ', ' + r.p.lon.toFixed(5))));
    head.append(ic, txt);
    const act = el('div', 'pact'), btn = (label, fn, cls) => { const b = el('button', 'btn sm' + (cls ? ' ' + cls : ''), label); b.onclick = fn; act.append(b); return b; };
    btn('Route', () => { $('places').hidden = true; if(S.route) clearRoute(); if(r.p.park){ S.travel = 'foot'; store.set('travel', 'foot'); } chooseDest(r.p); }, 'pri');
    btn('Zeigen', () => { $('places').hidden = true; if(map){ S.follow = false; $('locate').classList.remove('on'); map.easeTo({center:[r.p.lon, r.p.lat], zoom:16, pitch:0, bearing:0}); } });
    li.append(head, act);
    if(r.style){
      // Eigenes Symbol und eigene Farbe; gespeichert wird sofort
      const id = r.kind + ':' + r.key, box = el('div', 'picker');
      const set = change => {
        if(r.kind === 'f'){ const f = storedFav(); if(f[r.key]){ change(f[r.key]); store.set('fav', f); } }
        else { const list = storedList('places'); if(list[r.key]){ change(list[r.key]); store.set('places', list); } }
        pickerFor = id; renderFolder(); renderPlaces();
      };
      const icons = el('div', 'picons'), colors = el('div', 'pcolors');
      for(const k of PLACE_ICONS){
        const b = el('button'); html(b, iconSvg(k)); b.setAttribute('aria-label', 'Symbol ' + k); b.setAttribute('aria-pressed', k === r.icon);
        b.onclick = () => set(p => { p.icon = k; }); icons.append(b);
      }
      PLACE_COLORS.forEach((c, i) => {
        const b = el('button', i ? '' : 'auto'); b.setAttribute('aria-label', i ? 'Farbe ' + i : 'Standardfarbe'); b.setAttribute('aria-pressed', (r.color || 0) === i);
        if(c) b.style.setProperty('background', c);
        b.onclick = () => set(p => { if(i) p.color = i; else delete p.color; }); colors.append(b);
      });
      box.append(icons, colors); box.hidden = pickerFor !== id;
      btn('Symbol', () => { pickerFor = box.hidden ? id : null; box.hidden = !box.hidden; });
      li.append(box);
    }
    if(r.edit){
      const form = el('div', 'pedit'), inp = el('input'), ok = el('button', 'btn sm pri', 'Speichern'), no = el('button', 'btn sm', 'Abbrechen');
      inp.type = 'text'; inp.maxLength = 60; inp.value = r.name; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', 'Neuer Name');
      form.hidden = true; form.append(inp, ok, no);
      const write = fn => { const list = storedList('places'); fn(list); store.set('places', list); renderFolder(); renderPlaces(); };
      btn('Umbenennen', () => { form.hidden = false; act.hidden = true; inp.focus(); inp.select(); });
      if(r.key > 0) btn('Nach oben', () => write(list => { const [x] = list.splice(r.key, 1); list.splice(r.key - 1, 0, x); }));
      ok.onclick = () => { const name = inp.value.trim().slice(0, 60); if(name) write(list => { if(list[r.key]) list[r.key].name = name; }); };
      inp.onkeydown = e => { if(e.key === 'Enter') ok.onclick(); };
      no.onclick = () => { form.hidden = true; act.hidden = false; };
      li.append(form);
    }
    // Löschen braucht zwei Tipps
    const del = btn('Löschen', () => {
      if(!del.classList.contains('arm')){ del.classList.add('arm'); del.textContent = 'Wirklich löschen?'; setTimeout(() => { del.classList.remove('arm'); del.textContent = 'Löschen'; }, 3500); return; }
      if(r.kind === 'k') store.set('parked', null);
      else if(r.kind === 'f'){ const f = storedFav(); delete f[r.key]; store.set('fav', f); }
      else { const list = storedList('places'); list.splice(r.key, 1); store.set('places', list); }
      renderFolder(); renderPlaces();
    }, 'danger');
    ul.append(li);
  }
}
$('placesBtn').onclick = () => { closeSearch(); $('settings').hidden = true; pickerFor = null; renderFolder(); $('places').hidden = false; };
$('placesX').onclick = () => { $('places').hidden = true; };

let placeMarkers = [];
function renderPlaces(){
  if(!map) return;
  placeMarkers.forEach(m => m.remove()); placeMarkers = [];
  const fav = storedFav(), all = [];
  if(fav.home) all.push({...fav.home, label:'Zuhause', icon:fav.home.icon || 'home'});
  if(fav.work) all.push({...fav.work, label:'Arbeit', icon:fav.work.icon || 'work'});
  storedList('places').forEach(p => all.push({...p, label:p.name, icon:p.icon || 'star'}));
  const parked = storedPark();
  if(parked) all.push({lat:parked.lat, lon:parked.lon, label:'Geparktes Auto', sub:'Abgestellt ' + ago(parked.t), icon:'parking', park:true});
  for(const p of all){
    if(!isFinite(p.lat) || !isFinite(p.lon)) continue;
    const el = document.createElement('div'); el.className = 'pm'; html(el, iconSvg(p.icon)); paintBadge(el, p.color); el.setAttribute('role', 'button'); el.setAttribute('aria-label', p.label);
    el.addEventListener('click', e => { e.stopPropagation(); if(p.park && !S.nav && !S.addVia){ S.travel = 'foot'; store.set('travel', 'foot'); } if(!S.nav) openPick({lat:p.lat, lng:p.lon}, {name:p.label, sub:p.sub || p.name, stay:true}); });
    placeMarkers.push(new maplibregl.Marker({element:el}).setLngLat([p.lon, p.lat]).addTo(map));
  }
}

/* ---------- Einstellungen ---------- */
function syncSettings(){
  document.querySelectorAll('.sw[data-o]').forEach(b => b.setAttribute('aria-checked', !!OPT[b.dataset.o]));
  document.querySelectorAll('.seg button[data-mode]').forEach(b => b.setAttribute('aria-checked', b.dataset.mode === S.mode));
  $('oDynamic').hidden = !PAL;
  $('oFs').setAttribute('aria-checked', !!document.fullscreenElement);
  $('uOver').value = CFG.overpass; $('uDem').value = CFG.dem; $('uDay').value = CFG.styleDay; $('uNight').value = CFG.styleNight; $('uRoute').value = CFG.routing; $('uPhoton').value = CFG.photon;
  if(APP && APP.lockAvailable){
    $('oLock').hidden = !APP.lockAvailable(); $('oLock').setAttribute('aria-checked', APP.lockEnabled());
  }
  if(APP && APP.blockedHosts){
    const b = hostList(APP.blockedHosts());
    $('blockedBox').hidden = !b.length;
    $('blockedText').textContent = 'Die App hat Verbindungen zu Servern blockiert, die nicht freigegeben sind: ' + b.join(', ') + '. Wenn die Karte oder ein Dienst deshalb nicht lädt, kannst du sie freigeben.';
  }
  if(APP){
    const st = APP.ttsStatus();
    $('ttsBox').hidden = false;
    $('ttsInfo').textContent = st === 'ok' ? 'Die Sprachausgabe des Geräts ist bereit.'
      : st === 'nolang' ? 'Die installierte Sprachausgabe hat keine deutsche Stimme. Bitte in den Einstellungen eine deutsche Stimme laden.'
      : 'Auf diesem Gerät ist keine Sprachausgabe eingerichtet, Ansagen bleiben stumm. Auf GrapheneOS ist keine vorinstalliert: eine freie Sprachausgabe mit deutscher Stimme installieren (zum Beispiel SherpaTTS oder eSpeak NG) und dort als Standard wählen.';
  }
}
$('oFs').hidden = !!APP; $('oSecure').hidden = !APP;
if(APP) APP.setSecure(!!OPT.secure);
$('setBtn').onclick = () => { closeSearch(); $('places').hidden = true; renderDiag(); syncSettings(); $('settings').hidden = false; };
$('setX').onclick = () => { $('settings').hidden = true; };
document.querySelectorAll('.sw[data-o]').forEach(b => b.onclick = () => {
  const k = b.dataset.o; OPT[k] = !OPT[k]; store.set('opt', OPT); b.setAttribute('aria-checked', OPT[k]);
  if(k === 'secure' && APP) APP.setSecure(OPT[k]);
  if(k === 'traffic') loadTraffic();
  if(k === 'pois' && map) applyPois();
  if(k === 'relief') addRelief();
  if(k === 'mapLook' && map) styleFor(S.theme).then(st => map.setStyle(st));
  if(k === 'zoomBtns') applyZoomBtns();
  if(k === 'speedo') showSpeed();
  if(k === 'northUp'){ syncCompass(); if(S.nav && S.pos && S.follow) camera(shown || S.pos, shown ? shown.hd : S.heading); }
  if(k === 'limits'){ if(OPT.limits && S.nav) loadLimits(S.along); else clearLimits(); }
  if(k === 'stops'){ if(OPT.stops && S.nav) loadStops(S.along); else clearStops(); }
  if(k === 'dynamic'){
    applyColors();
    if(map && map.getLayer('route-line')){ const c = routeColors(); map.setPaintProperty('route-line', 'line-color', c[0]); map.setPaintProperty('route-case', 'line-color', c[1]); map.setPaintProperty('route-glow', 'line-color', c[0]); }
  }
  if(k === 'recents' && !OPT[k]) store.set('recent', []);
  if(/^no/.test(k) && S.route && !S.nav && S.dest) chooseDest(S.dest);
});
async function applyTheme(){
  const t = resolveTheme(), changed = t !== S.theme;
  S.theme = t; document.documentElement.dataset.theme = t; applyColors();
  if(APP && APP.barStyle) APP.barStyle(t === 'dark');
  if(changed && map) map.setStyle(await styleFor(t));
}
window.navSystemTheme = applyTheme;   // ruft die App auf, wenn das System zwischen Hell und Dunkel wechselt
if(darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme);
document.querySelectorAll('.seg button[data-mode]').forEach(b => b.onclick = () => { S.mode = b.dataset.mode; store.set('mode', S.mode); applyTheme(); syncSettings(); });
$('oFs').onclick = () => {
  try{ (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).then(syncSettings, () => {}); }catch(e){}
};
$('wipe').onclick = () => { store.set('recent', []); store.set('fav', {}); store.set('places', []); store.set('parked', null); renderPlaces(); toast('Verlauf und gespeicherte Orte gelöscht', 2000); };
// Alles löschen: in der App über einen Dialog des Systems (entfernt auch Freigaben und App-Sperre), sonst nach zweitem Tipp
$('wipeAll').onclick = () => {
  if(APP && APP.wipeAll){ APP.wipeAll(); return; }
  const b = $('wipeAll');
  if(!b.classList.contains('arm')){ b.classList.add('arm'); b.textContent = 'Wirklich alles löschen?'; setTimeout(() => { b.classList.remove('arm'); b.textContent = 'Alle Daten der App löschen'; }, 3500); return; }
  try{ localStorage.clear(); }catch(e){}
  location.reload();
};
$('uSave').onclick = async () => {
  const v = {styleDay:$('uDay').value.trim(), styleNight:$('uNight').value.trim(), routing:$('uRoute').value.trim(), photon:$('uPhoton').value.trim(), overpass:$('uOver').value.trim(), dem:$('uDem').value.trim()};
  for(const k in v) if(!okUrl(v[k])){ toast('Bitte nur vollständige https-Adressen eintragen.'); return; }
  store.set('servers', v); loadCfg(); nightOk = null; syncSettings();
  if(APP && APP.requestHosts){   // eigene Server brauchen in der App eine Freigabe im Systemdialog
    const known = hostList(APP.allowedHosts()), want = [];
    for(const k in v){ try{ const h = new URL(v[k].replace(/[{}]/g, '')).hostname; if(!known.includes(h) && !want.includes(h)) want.push(h); }catch(e){} }
    if(want.length) APP.requestHosts(JSON.stringify(want));
  }
  if(map) map.setStyle(await styleFor(S.theme));
  toast('Dienste gespeichert', 2000);
};
$('uReset').onclick = async () => { if(APP && APP.resetHosts) APP.resetHosts(); store.set('servers', {}); loadCfg(); nightOk = null; syncSettings(); if(map) map.setStyle(await styleFor(S.theme)); toast('Standard-Dienste aktiv', 2000); };
$('oLock').onclick = () => { if(APP && APP.setLock) APP.setLock(!APP.lockEnabled()); };   // die App fragt vorher nach Fingerabdruck oder PIN
window.navLockChanged = () => syncSettings();
// Diagnose: Zustand ohne persönliche Daten (keine Koordinaten, keine Ziele)
const ERRORS = [];
addEventListener('error', e => { ERRORS.push(clip(e.message, 120)); if(ERRORS.length > 5) ERRORS.shift(); });
addEventListener('unhandledrejection', e => { ERRORS.push(clip(e.reason && e.reason.message || String(e.reason), 120)); if(ERRORS.length > 5) ERRORS.shift(); });
function renderDiag(){
  const sec = t => t ? Math.round((Date.now() - t)/1000) + ' s' : 'nie', rows = [];
  let n = {};
  try{ if(APP && APP.diag) n = JSON.parse(APP.diag()); }catch(e){}
  if(n.version) rows.push('App ' + clip(n.version, 20) + ' · Android-Stufe ' + (n.sdk | 0) + ' · WebView ' + clip(n.webview, 30));
  rows.push('Standortweg: ' + (GPS.mode || 'noch keiner') + ' · Abfragen ' + GPS.polls + ' · gültig ' + GPS.ok + ' · Fehler ' + GPS.fails + ' · letzter Status ' + GPS.lastStatus);
  rows.push('Letzter Fix in der Oberfläche: vor ' + sec(S.fixAt) + (S.manual ? ' · von Hand gesetzt' : '') + (S.sim ? ' · Demo' : ''));
  if(APP && APP.diag){
    rows.push('Berechtigung: genau ' + (n.fine ? 'ja' : 'NEIN') + ' · ungefähr ' + (n.coarse ? 'ja' : 'NEIN'));
    rows.push('Standortdienst: ' + (n.service ? 'an' : 'AUS') + ' · GPS ' + (n.gps ? 'an' : 'AUS') + ' · Netz ' + (n.net ? 'an' : 'aus'));
    rows.push('Fixe in der App: ' + (n.fixes | 0) + ' · letzter vor ' + (n.age < 0 ? 'nie' : Math.round(n.age/1000) + ' s') + ' · Quelle ' + clip(n.provider, 12));
    rows.push('Zielführung: ' + (n.nav ? 'aktiv' : 'aus') + ' · im Vordergrund: ' + (n.resumed ? 'ja' : 'nein') + ' · App-Sperre: ' + (n.lock ? 'an' : 'aus'));
    rows.push('Blockierte Server: ' + hostList(APP.blockedHosts()).length);
  }
  rows.push('Musiksteuerung: ' + (APP && APP.mediaKey ? 'verfügbar' : 'NICHT verfügbar') + ' · Fahrmodus: ' + (document.body.classList.contains('car') ? 'an' : 'aus'));
  rows.push('Karte: ' + (map ? (map.loaded() ? 'geladen' : 'lädt') : 'nicht gestartet') + ' · online: ' + (navigator.onLine === false ? 'nein' : 'ja'));
  rows.push('Fehler: ' + (ERRORS.length ? ERRORS.join(' | ') : 'keine'));
  $('diag').textContent = rows.join('\n');
}
$('diagBtn').onclick = renderDiag;
function hostList(json){ try{ const a = JSON.parse(json); return Array.isArray(a) ? a.filter(h => typeof h === 'string').slice(0, 40) : []; }catch(e){ return []; } }
$('blockedAllow').onclick = () => { if(APP && APP.requestHosts) APP.requestHosts(JSON.stringify(hostList(APP.blockedHosts()).slice(0, 10))); };
// Nach einer Freigabe im Systemdialog: Karte neu laden
window.navHostsChanged = () => { location.reload(); };
$('ttsOpen').onclick = () => { if(APP) APP.openTtsSettings(); };

/* ---------- Ziele aus anderen Apps (geo:-Links) und Zurück-Taste ---------- */
window.navOpenUri = function(uri){
  if(!uri || S.nav) { if(S.nav) toast('Erst die laufende Zielführung beenden.'); return; }
  let q = null, lat = NaN, lon = NaN, label = '';
  const m = /^geo:([^?;]*)[^?]*(?:\?(.*))?$/i.exec(uri), g = /^google\.navigation:(.*)$/i.exec(uri);
  const params = new URLSearchParams(m ? (m[2] || '') : g ? g[1] : '');
  if(m){ const c = m[1].split(','); lat = parseFloat(c[0]); lon = parseFloat(c[1]); }
  if(params.get('q')){
    const c = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*(?:\((.*)\))?\s*$/.exec(params.get('q'));
    if(c){ lat = parseFloat(c[1]); lon = parseFloat(c[2]); label = c[3] || ''; } else q = params.get('q').trim();
  }
  $('settings').hidden = true; $('pick').hidden = true;
  // Von außen kommende Ziele werden nur angezeigt. Suche und Route starten erst nach einem Tippen.
  if(q){
    if(S.route) clearRoute();
    $('q').value = q.slice(0, 200); $('qClear').hidden = false; S.lastSearched = null;
    html($('results'), '<li class="cap">Aus anderer App übernommen. „Suchen“ startet die Suche</li>'); $('qSearch').hidden = false; return;
  }
  if(isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)){
    openPick({lat, lng: lon}, {name: label.slice(0, 80) || 'Geteilter Ort'});
  }
};
window.navBack = function(){
  if(document.body.classList.contains('music')){ document.body.classList.remove('music'); return true; }
  if(S.addVia){ S.addVia = false; closeSearch(); $('pick').hidden = true; if(S.dest) $('sheet').hidden = false; return true; }
  if(!$('welcome').hidden){ $('welcomeOk').click(); return true; }
  if(!$('savePanel').hidden){ $('savePanel').hidden = true; return true; }
  if(!$('places').hidden){ $('places').hidden = true; return true; }
  if(!$('settings').hidden){ $('settings').hidden = true; return true; }
  if(!$('tinfo').hidden){ $('tinfo').hidden = true; return true; }
  if(!$('stops').hidden){ $('stops').hidden = true; return true; }
  if(!$('osk').hidden || $('results').innerHTML){ closeSearch(); return true; }
  if(!$('pick').hidden){ $('pickX').click(); return true; }
  if(!$('sheet').hidden){ clearRoute(); return true; }
  return false;
};

/* Nach „Standort hier setzen“ ein vorgemerktes Ziel fortsetzen */
const _onFix = onFix;
onFix = function(f){ _onFix(f); S.gpsOk = true; if(S.pendingDest){ const d = S.pendingDest; S.pendingDest = null; chooseDest(d); } };

// Quellenhinweis kurz beim Start, dauerhaft in den Einstellungen unter „Karte und Lizenzen“
setTimeout(() => { $('credit').classList.add('gone'); setTimeout(() => { $('credit').hidden = true; }, 900); }, 8000);
if(!store.get('tip', false)) $('welcome').hidden = false;
initMap().then(() => { renderPlaces(); if(APP){ const u = APP.takeIntent(); if(u) navOpenUri(u); } });
