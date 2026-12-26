import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const [input, output] = process.argv.slice(2);
if (!output) throw Error('Usage: node build-tr.mjs Play12-Bricks-MS.html output.html');
const base = readFileSync(input,'utf8');
const sha = text => createHash('sha256').update(text).digest('hex');
if (sha(base) !== '1cf4298e8ddc5ef19774dff34ab8d7bc6835b5f83949139e1b12dfc4493f18b0')
  throw Error('Use the verified Play12-Bricks-MS.html from Library');
let html = base;
const file = name => readFileSync(new URL(name,import.meta.url),'utf8');
const hook = (old,value) => {
  if (html.split(old).length !== 2) throw Error('Transition hook missing: '+old);
  html = html.replace(old, () => value);
};
const engine = file('transitions.mjs').replace(/^export /gm,'');
hook('</script><script>const el=', '</script><script>globalThis.Play12BrickTransitions=(()=>{'+engine+
  '\nreturn {analyzeBrickTransitions};})();</script><script>const el=');
hook('info();\n</script></body></html>',file('sandbox-tr.js')+'\ninfo();\n</script></body></html>');
hook('</style></head>',`
.trLane{background:#e7f4f6;border-bottom:1px solid #b7d8df}
.trMarker{cursor:pointer}.trMarker:focus{outline:2px solid #145464}
#trBoundaries{max-height:155px;overflow:auto;display:flex;flex-wrap:wrap;gap:4px}
#trBoundaries button[aria-pressed=true]{border:2px solid #16566d}.trProblem{color:#a32122}
#trDetails dd{margin:0 0 4px 14px}#trDetails dt{font-weight:650}
</style></head>`);
hook('<div id="positionLegend"', '<label><input id="trVisible" type="checkbox" checked> Слой переходов TR</label><div id="positionLegend"');
hook('<div class="more"><section', `<section class="panel"><h2>Переходы TR01–TR04</h2>
<p class="muted">Предварительные кандидаты. Исполнимость проверяется при назначении аппликатуры.</p>
<p id="trSummary"></p><p id="trDistances" class="muted"></p><div id="trBoundaries" aria-label="Границы кирпичиков"></div>
<div id="trDetails" aria-live="polite"></div></section><div class="more"><section`);
hook('analyzeMS();activeRoute=0;', 'analyzeMS();analyzeTR();activeRoute=0;');
hook('renderMSPanel();renderScore(r)', 'renderMSPanel();renderTRPanel();renderScore(r)');
hook('renderMSLane(axis,scroll,l,scale);scroll.scrollLeft=', 'renderMSLane(axis,scroll,l,scale);renderTRLane(axis,scroll,l,scale);scroll.scrollLeft=');
hook('ids:MS.partitionAt(msRoute(),msIndex)}}};const url=', 'ids:MS.partitionAt(msRoute(),msIndex)}},transitions:trReport};const url=');
hook('a.download="Play12-bricks-ms-report.json"', 'a.download="Play12-bricks-tr-report.json"');
const scripts = text => [...text.matchAll(/<script>([\s\S]*?)<\/script>/g)].slice(0,3).map(m=>m[1]);
if (JSON.stringify(scripts(base)) !== JSON.stringify(scripts(html))) throw Error('Position or MS algorithm changed');
writeFileSync(output,html);
