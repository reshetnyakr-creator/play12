/* Approved whole-strip SVG assets for Piano View. */
(function (global) {
  "use strict";
  const ROOT = "assets/play12-v07";
  const FILES = [["red","crad_red.svg"],["orange","crad_orange.svg"],["yellow","crad_yello.svg"],
    ["green","crad_green.svg"],["blue","crad_blue.svg"],["purple","crad_purpl.svg"],["pink","crad_pink.svg"]];

  // The twelve visible text elements in the original, uncut artwork.
  const GLYPH_INDICES = [78,79,80,83,88,82,84,81,89,85,86,87];
  function glyphNodes(source) {
    const texts=source.querySelectorAll("text");
    return GLYPH_INDICES.map(index=>texts[index]);
  }
  const NS = "http://www.w3.org/2000/svg";
  const PIXELS_PER_UNIT = 3;

  async function measureStrip(source) {
    // Use the browser's actual SVG image font fallback, as in the final strip.
    const picture = source.cloneNode(true);
    const style = picture.createElementNS(NS, "style");
    picture.documentElement.append(style);
    const canvas = document.createElement("canvas");
    canvas.width = 432 * PIXELS_PER_UNIT;
    canvas.height = 128 * PIXELS_PER_UNIT;
    const context = canvas.getContext("2d", {willReadFrequently:true});
    const bounds = [];
    for (const glyph of glyphNodes(picture)) {
      glyph.setAttribute("data-measure-glyph","");
      style.textContent = "svg * {visibility:hidden!important} [data-measure-glyph], [data-measure-glyph] * {visibility:visible!important}";
      const url = svgUrl(picture);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        context.clearRect(0,0,canvas.width,canvas.height);
        context.drawImage(image,0,0,canvas.width,canvas.height);
        const pixels = context.getImageData(0,0,canvas.width,canvas.height).data;
        let left = canvas.width, right = 0;
        for (let y=0;y<canvas.height;y++) for (let x=0;x<canvas.width;x++) {
          if (!pixels[(y*canvas.width+x)*4+3]) continue;
          left = Math.min(left,x);
          right = Math.max(right,x+1);
        }
        if (right<=left) throw new Error(`Card glyph ${glyph.textContent.trim()} is missing`);
        bounds.push([left/PIXELS_PER_UNIT,right/PIXELS_PER_UNIT]);
      } finally {
        URL.revokeObjectURL(url);
        glyph.removeAttribute("data-measure-glyph");
      }
    }
    return bounds;
  }

  function svgUrl(source) {
    return URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(source)], {type:"image/svg+xml"}));
  }

  async function loadDesktopArtwork() {
    return Object.fromEntries(await Promise.all(FILES.map(async ([name,file])=>{
      const response=await fetch(`${ROOT}/${file}`);
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      const source=new DOMParser().parseFromString(await response.text(),"image/svg+xml");
      const bounds=await measureStrip(source);
      return [name,{bounds,render(translations){
        const copy=source.cloneNode(true);
        glyphNodes(copy).forEach((glyph,index)=>{
          const dx=translations[index];
          if (dx==null) glyph.setAttribute("visibility","hidden");
          else if (dx) glyph.setAttribute("transform",`translate(${dx} 0) ${glyph.getAttribute("transform")||""}`);
        });
        return svgUrl(copy);
      }}];
    })));
  }

  async function loadReadyAssets({desktopAlignment=false}={}) {
    const pianoUrl = `${ROOT}/Piano_Roll.svg`;
    const [response,desktopArtwork] = await Promise.all([fetch(pianoUrl),desktopAlignment?loadDesktopArtwork():null]);
    if (!response.ok) throw new Error(`Piano_Roll.svg: HTTP ${response.status}`);
    return Object.freeze({
      id: "approved-whole-card-strips-v1",
      pianoUrl,
      pianoSvgText: await response.text(),
      desktopArtwork,
      cycleNames: Object.freeze(FILES.map(([name]) => name)),
      stripUrls: Object.freeze(Object.fromEntries(FILES.map(([name, file]) => [name, `${ROOT}/${file}`]))),
      stripWidth: 432,
      stripHeight: 128
    });
  }
  global.Play12CardThemes = Object.freeze({ loadReadyAssets });
})(window);
