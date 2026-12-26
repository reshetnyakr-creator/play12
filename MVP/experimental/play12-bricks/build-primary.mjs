import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {primaryLibrary} from './primary-library.mjs';

const [input, output]=process.argv.slice(2);
if(!output)throw Error('Usage: node build-primary.mjs Play12-Bricks-TR.html output.html');
const file=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const base=readFileSync(input,'utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
if(sha(base)!=='3176ff1fb013b36ce9dbcbe77853af6b7aa15c91182e6e3e537d4b19229d06f6')
  throw Error('Verified prior TR sandbox required');
let html=base;
const hook=(old,now)=>{
  if(html.split(old).length!==2)throw Error('Missing or ambiguous sandbox hook: '+old);
  html=html.replace(old,()=>now);
};
const core=['beginner-transitions.mjs','primary-geometry.mjs','tr01-comfort.mjs','special-execution.mjs','primary-fingering.mjs'].map(name=>
  file(name).replace(/^import .*;\n/gm,'').replace(/^export /gm,'')).join('\n');
const library=JSON.stringify(primaryLibrary()).replaceAll('<','\\u003c');
hook('</script><script>const el=', '</script><script>globalThis.Play12BrickPrimary=(()=>{'+core+
  '\nreturn {beginnerTransitionMap,makePrimaryGeometry,controlRightSequentialAccess,sequentialFrameDisplay,assignPrimaryFingering,auditPrimaryFingering,library:'+
  library+'};})();</script><script>const el=');
hook('let profile=DEFAULT_PROFILE,','let profile=globalThis.Play12BrickPrimary.controlRightSequentialAccess(DEFAULT_PROFILE),');
hook('for(const d of map(profile)){','for(const d of globalThis.Play12BrickPrimary.sequentialFrameDisplay(profile,map(profile))){');
hook('info();\n</script></body></html>',file('sandbox-primary.js')+'\ninfo();\n</script></body></html>');
hook('</style></head>',`
#principalDetail pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:50vh;overflow:auto;background:#f4f7fa;padding:10px}
.scoreNote[role=button]{cursor:pointer}
.specialWarning{padding:10px;border-left:4px solid #b65b0f;background:#fff2db}
.specialOption{margin-block:8px}
</style></head>`);
hook('<div id="positionLegend"', '<label><input id="principalFingers" type="checkbox" checked> Пальцы</label><label><input id="principalIssues" type="checkbox" checked> Замечания</label><div id="positionLegend"');
hook('<div class="more"><section', `<section class="panel"><h2>Первичная аппликатура</h2>
<p id="principalSummary"></p><p class="muted">Назначения относятся к основному маршруту. Цвет позиции сохранён. Красная обводка отмечает пропуск или физическую проблему, жёлтая — остальные замечания.</p>
<label for="principalLookup">ID атаки</label> <input id="principalLookup"> <button id="principalOpen">Диагностика атаки</button>
<div id="principalDetail" aria-live="polite"></div></section><div class="more"><section`);
hook('analyzeMS();analyzeTR();activeRoute=0;', 'analyzeMS();analyzeTR();analyzePrimary();activeRoute=0;');
hook('renderTRLane(axis,scroll,l,scale);scroll.scrollLeft=', 'renderTRLane(axis,scroll,l,scale);renderPrimaryNotes(g,scroll);scroll.scrollLeft=');
hook('transitions:trReport};const url=', 'transitions:trReport,primary:primaryResult,audit:primaryAudit,specialSelections:primarySelections};const url=');
hook('a.download="Play12-bricks-tr-report.json"', 'a.download="Play12-bricks-primary-report.json"');
hook("  DISTANCE_ABOVE_FOUR_SEMITONES:'Расстояние больше 4 полутонов',","  DISTANCE_ABOVE_FOUR_SEMITONES:'Расстояние больше 4 полутонов',\n  DISTANCE_ABOVE_TWO_SEMITONES:'Расстояние больше 2 полутонов',\n  NO_APPROVED_CROSSING_COLOR_ROW:'Нет утверждённой строки для цветов клавиш',\n  NO_APPROVED_BEGINNER_COMBINATION:'Нет утверждённой комбинации Beginner',");
const scripts=s=>[...s.matchAll(/<script>([\s\S]*?)<\/script>/g)].slice(0,4).map(m=>m[1]);
if(JSON.stringify(scripts(base))!==JSON.stringify(scripts(html)))throw Error('Changed original position/MS/TR program');
writeFileSync(output,html);
