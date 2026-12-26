import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {libraryReferences} from './library-references.mjs';

const [input, output] = process.argv.slice(2);
if (!output) throw Error('Usage: node build.mjs original-Play12-Bricks.html output.html');
const base = readFileSync(input,'utf8');
const expected = '09bb8a1246db2afbd20169ac6a523c5129e26fc69971dc67395655783d71b9fc';
const sha = value => createHash('sha256').update(value).digest('hex');
if (sha(base) !== expected) throw Error('Use the verified Play12-Bricks.html v3 from Library');
let html = base;
const file = name => readFileSync(new URL(name, import.meta.url),'utf8');
const replace = (old,value) => {
  if (html.split(old).length !== 2) throw Error('Sandbox hook missing or ambiguous: '+old);
  html = html.replace(old, () => value);
};
const engine = file('structures.mjs').replace(/^export /gm,'');
const data = JSON.stringify(libraryReferences()).replaceAll('<','\\u003c');
const bundled = '<script>globalThis.Play12BrickStructures=(()=>{'+engine+
  '\nreturn {recognizeBrickStructures,partitionAt,library:'+data+'};})();</script>';
replace('</script><script>const el=', '</script>'+bundled+'<script>const el=');
replace('info();\n</script></body></html>',file('sandbox-ms.js')+'\ninfo();\n</script></body></html>');
replace('</style></head>',`
.msLane{background:#f6f1ff;border-bottom:1px solid #ddd0f2}
.msStructure{cursor:pointer}.msStructure:focus rect{stroke:#251053;stroke-width:2}
.msControls{margin-bottom:12px}#msIndex{width:13ch}#msList button{margin:0 4px 4px 0}
</style></head>`);
replace('<div id="positionLegend"', `<label><input id="msVisible" type="checkbox" checked> Слой структур MS</label><div id="positionLegend"`);
replace('<div class="more"><section', `<section class="panel"><h2>Нотные структуры</h2>
<div class="row msControls"><label for="msIndex">Разбиение</label><input type="text" inputmode="numeric" id="msIndex">
<span id="msTotal"></span><button id="msPrev">Предыдущее</button><button id="msNext">Следующее</button></div>
<div id="msList" aria-label="Структуры выбранного кирпичика"></div><div id="msDetails" aria-live="polite"></div></section>
<div class="more"><section`);
replace('function reset(){data=null;', 'function reset(){data=null;msReport=null;');
replace('data=analyze(profile,track.notes,usedWeights);activeRoute=0;', 'data=analyze(profile,track.notes,usedWeights);analyzeMS();activeRoute=0;');
replace('activeRoute=Number(el("route").value);activeBrick=0;', 'activeRoute=Number(el("route").value);activeBrick=0;msIndex=0n;msSelected=null;');
replace('axis.append(a);scroll.append(g);scroll.scrollLeft=', 'axis.append(a);scroll.append(g);renderMSLane(axis,scroll,l,scale);scroll.scrollLeft=');
replace('showBrick(r,b);renderScore(r)', 'showBrick(r,b);renderMSPanel();renderScore(r)');
replace('candidatePositions:data.candidateCounts[i]}))};const url=',
  'candidatePositions:data.candidateCounts[i]})),noteStructures:{...msReport,selectedPartition:{routeId:msRoute().id,ordinal:String(msIndex+1n),ids:MS.partitionAt(msRoute(),msIndex)}}};const url=');
replace('a.download="Play12-bricks-report.json"', 'a.download="Play12-bricks-ms-report.json"');
const stageOne = text => [...text.matchAll(/<script>([\s\S]*?)<\/script>/g)].slice(0,2).map(m=>m[1]);
if (JSON.stringify(stageOne(html)) !== JSON.stringify(stageOne(base))) throw Error('Stage-1 scripts changed');
writeFileSync(output,html);
