'use strict';
/* Eigene Kartenoptik: färbt den geladenen Kartenstil (OSM Liberty von OpenFreeMap) für Tag und Nacht um.
   Reine Funktion ohne Zugriff auf Seite oder Netz: bekommt das Stil-Objekt, gibt ein neues zurück.
   Passt der Stil nicht (zu wenige bekannte Ebenen), bleibt er unverändert. */
(function(){
  const DAY = {
    land:'#f2f1ec', residential:'#eceae4', park:'#bfe4b0', parkLine:'#a6d596', wood:'#acd79d', grass:'#cdeabf', sand:'#f1e8cf', ice:'#e6f1f3',
    pitch:'#d9e8c7', cemetery:'#d6e2cc', hospital:'#f6e3e6', school:'#efecd6', water:'#8ec5f4', aeroway:'#e3e5e1', aeroLine:'#f4f5f2',
    building:'#e4e0d8', buildingLine:'#d3cec4', building3d:'#ece8e0',
    minor:'#ffffff', minorCase:'#d2d4ce', secondary:'#fff6cf', secondaryCase:'#d9c98e', primary:'#ffe9a3', primaryCase:'#e2bd58',
    motorway:'#ffbd6e', motorwayCase:'#d98a34', path:'#ffffff', rail:'#b4bac0', boundary:'#8f98a8',
    place:'#263040', placeMinor:'#5a4a52', halo:'rgba(255,255,255,.85)', roadLabel:'#566070', waterLabel:'#356fb5',
    sky:'#8fc0f2', horizon:'#dbe8f3', fog:'#f2f1ec'
  };
  const NIGHT = {
    land:'#121a28', residential:'#151e2e', park:'#15302a', parkLine:'#1b3b33', wood:'#132e27', grass:'#17342b', sand:'#262a2c', ice:'#1c2a36',
    pitch:'#183428', cemetery:'#182b29', hospital:'#2a2130', school:'#23252f', water:'#0d2b52', aeroway:'#1a2333', aeroLine:'#27324a',
    building:'#182031', buildingLine:'#222c40', building3d:'#1d2638',
    minor:'#303c54', minorCase:'#0b111b', secondary:'#3f4d6b', secondaryCase:'#0b111b', primary:'#52648a', primaryCase:'#0b111b',
    motorway:'#9a7a3e', motorwayCase:'#2b2110', path:'#33405a', rail:'#2f3a4e', boundary:'#55627a',
    place:'#dbe3f0', placeMinor:'#9aa8bd', halo:'rgba(9,14,23,.9)', roadLabel:'#a7b4c8', waterLabel:'#6fa1dc',
    sky:'#050a14', horizon:'#15233b', fog:'#121a28'
  };

  // Schriftgrößen für die Fahrt etwas anheben; die Form (Stufen oder Ausdruck) bleibt erhalten
  function scale(v, f){
    if(typeof v === 'number') return Math.round(v*f*10)/10;
    if(Array.isArray(v)){
      const o = v.slice();
      if(o[0] === 'interpolate') for(let i = 4; i < o.length; i += 2) o[i] = scale(o[i], f);
      else if(o[0] === 'step'){ o[2] = scale(o[2], f); for(let i = 4; i < o.length; i += 2) o[i] = scale(o[i], f); }
      return o;
    }
    if(v && typeof v === 'object' && Array.isArray(v.stops)) return Object.assign({}, v, {stops:v.stops.map(s => [s[0], scale(s[1], f)])});
    return v;
  }

  function roadColors(id, P){
    const casing = /_casing$/.test(id);
    if(/motorway/.test(id)) return casing ? P.motorwayCase : P.motorway;
    if(/trunk_primary/.test(id)) return casing ? P.primaryCase : P.primary;
    if(/secondary_tertiary|_link/.test(id)) return casing ? P.secondaryCase : P.secondary;
    if(/path_pedestrian/.test(id)) return casing ? P.minorCase : P.path;
    return casing ? P.minorCase : P.minor;
  }

  window.navMapTheme = function(source, dark){
    if(!source || !Array.isArray(source.layers)) return source;
    const style = JSON.parse(JSON.stringify(source)), P = dark ? NIGHT : DAY;
    let hits = 0;
    const paint = (l, k, v) => { l.paint = l.paint || {}; l.paint[k] = v; hits++; };
    const hide = l => { l.layout = l.layout || {}; l.layout.visibility = 'none'; };
    const text = (l, color) => { paint(l, 'text-color', color); paint(l, 'text-halo-color', P.halo); paint(l, 'text-halo-width', 1.6); };
    for(const l of style.layers){
      const id = String(l.id || ''), t = l.type;
      if(t === 'background'){ paint(l, 'background-color', P.land); continue; }
      if(t === 'raster'){ if(dark) hide(l); else paint(l, 'raster-opacity', 0.55); continue; }   // helles Relief passt nicht zur Nacht
      if(t === 'fill-extrusion'){ paint(l, 'fill-extrusion-color', P.building3d); paint(l, 'fill-extrusion-opacity', dark ? 0.85 : 0.7); continue; }
      if(t === 'fill'){
        const c = id === 'park' ? P.park : id === 'landuse_residential' ? P.residential : id === 'landcover_wood' ? P.wood : id === 'landcover_grass' ? P.grass
          : id === 'landcover_ice' ? P.ice : id === 'landcover_sand' ? P.sand : /^landuse_(pitch|track)$/.test(id) ? P.pitch : id === 'landuse_cemetery' ? P.cemetery
          : id === 'landuse_hospital' ? P.hospital : id === 'landuse_school' ? P.school : id === 'water' ? P.water : id === 'aeroway_fill' ? P.aeroway
          : id === 'building' ? P.building : null;
        if(c){ paint(l, 'fill-color', c); if(id === 'building') paint(l, 'fill-outline-color', P.buildingLine); else if(l.paint) delete l.paint['fill-outline-color']; }
        else if(dark && l.paint && l.paint['fill-pattern']) hide(l);   // helle Muster (Feuchtgebiet, Plätze) nachts weglassen
        continue;
      }
      if(t === 'line'){
        if(/^(tunnel|road|bridge)_/.test(id)){
          if(/rail/.test(id)) paint(l, 'line-color', P.rail); else paint(l, 'line-color', roadColors(id, P));
        }else if(/^waterway_/.test(id)) paint(l, 'line-color', P.water);
        else if(id === 'park_outline') paint(l, 'line-color', P.parkLine);
        else if(/^aeroway_/.test(id)) paint(l, 'line-color', P.aeroLine);
        else if(/^boundary_/.test(id)) paint(l, 'line-color', P.boundary);
        continue;
      }
      if(t === 'symbol'){
        if(/^water_name/.test(id)) text(l, P.waterLabel);
        else if(id === 'road_label'){ text(l, P.roadLabel); if(l.layout && l.layout['text-size'] != null) l.layout['text-size'] = scale(l.layout['text-size'], 1.15); }
        else if(/^(place_|country_)/.test(id)){ text(l, P.place); if(l.layout && l.layout['text-size'] != null) l.layout['text-size'] = scale(l.layout['text-size'], 1.1); }
        else if(/^(state|continent)$/.test(id)) text(l, P.placeMinor);
        else if(/^poi_/.test(id)) text(l, P.roadLabel);
        else if(dark && /one_way_arrow/.test(id)) paint(l, 'icon-opacity', 0.45);
      }
    }
    if(hits < 25) return source;   // unbekannter Stil: nichts anfassen
    // Weiches Licht, damit Gebäude in der geneigten Ansicht nicht als dunkle Klötze wirken
    style.light = {anchor:'viewport', color:'#ffffff', intensity:dark ? 0.18 : 0.28, position:[1.3, 210, 35]};
    // Himmel und Dunst für die geneigte Ansicht während der Fahrt
    style.sky = {'sky-color':P.sky, 'horizon-color':P.horizon, 'fog-color':P.fog, 'sky-horizon-blend':0.6, 'horizon-fog-blend':0.7, 'fog-ground-blend':0.85,
      'atmosphere-blend':['interpolate', ['linear'], ['zoom'], 0, 1, 10, 0.6, 14, 0]};
    return style;
  };
})();
