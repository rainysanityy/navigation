'use strict';
/* Trusted Types: Die Seite verlangt per Content-Security-Policy, dass HTML und Skript-Adressen nur über
   benannte Regeln ins Dokument gelangen. Diese Datei legt die beiden Regeln an, bevor irgendetwas anderes läuft.
   - "nav": die einzige Stelle, über die app.js HTML einsetzt (siehe html()/addHTML() dort).
   - "default": gilt für fremden Code (Kartenbibliothek). Erlaubt nur deren eigenen Hintergrund-Worker
     (blob:-Adresse) und das Leeren eines Elements. Alles andere wird abgelehnt. */
(function(){
  // Die App braucht nur fetch(). Alle anderen Wege nach außen werden entfernt, damit eingeschleuster Code sie nicht nutzen kann.
  for(const name of ['WebSocket', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'EventSource', 'WebTransport']){
    try{ if(name in window) Object.defineProperty(window, name, {value:undefined, writable:false, configurable:false}); }catch(e){}
  }
  try{ Object.defineProperty(Navigator.prototype, 'sendBeacon', {value:() => false, writable:false, configurable:false}); }catch(e){}
  if(!window.trustedTypes || !trustedTypes.createPolicy) return;
  window.NAV_TT = trustedTypes.createPolicy('nav', {createHTML: s => String(s)});
  trustedTypes.createPolicy('default', {
    createHTML: s => { if(s === '') return ''; throw new TypeError('HTML aus fremdem Code abgelehnt'); },
    createScriptURL: u => { if(/^blob:/.test(String(u))) return u; throw new TypeError('Skript-Adresse abgelehnt'); },
    createScript: () => { throw new TypeError('Skript-Text abgelehnt'); }
  });
})();
