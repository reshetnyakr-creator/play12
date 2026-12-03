/* Author card modules for Main and original strips for Tutorial. */
(function (global) {
  "use strict";
  const ROOT = "assets/play12-v07";
  const FILES = [["red","crad_red.svg"],["orange","crad_orange.svg"],["yellow","crad_yello.svg"],
    ["green","crad_green.svg"],["blue","crad_blue.svg"],["purple","crad_purpl.svg"],["pink","crad_pink.svg"]];

  async function loadModules() {
    const response=await fetch("assets/play12-modular/outlines.json");
    if(!response.ok)throw new Error(`Play12 cards: HTTP ${response.status}`);
    const modules=await response.json();
    return {...modules,maxGlyphWidth:Math.max(...Object.values(modules.cards).map(card=>card.bounds[2]-card.bounds[0]))};
  }

  async function loadReadyAssets({modularCards=false}={}) {
    const pianoUrl = `${ROOT}/Piano_Roll.svg`;
    const [response,modules] = await Promise.all([fetch(pianoUrl),modularCards?loadModules():null]);
    if (!response.ok) throw new Error(`Piano_Roll.svg: HTTP ${response.status}`);
    return Object.freeze({
      id: modules ? "author-modular-cards-v1" : "approved-whole-card-strips-v1",
      pianoUrl,
      pianoSvgText: await response.text(),
      modules,
      cycleNames: Object.freeze(FILES.map(([name]) => name)),
      stripUrls: Object.freeze(Object.fromEntries(FILES.map(([name, file]) => [name, `${ROOT}/${file}`]))),
      stripWidth: 432,
      stripHeight: 128
    });
  }
  global.Play12CardThemes = Object.freeze({ loadReadyAssets });
})(window);
