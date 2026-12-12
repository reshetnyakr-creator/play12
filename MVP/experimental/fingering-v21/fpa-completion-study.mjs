import {writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import editor from '../../editor/core.js';
import {calculateV21} from './engine.mjs';
import {diagnosticConstraint,diagnostics,loadHappyBirthday,settings,sourceHash} from './fpa-study.mjs';

const [input,out,legacyPath,partialPath,commit]=process.argv.slice(2);
if(!input||!out||!legacyPath||!partialPath||!commit)throw Error('Expected backup output legacy-engine partial-engine commit');
const legacy=(await import(pathToFileURL(resolve(legacyPath)))).calculateV21;
const partial=(await import(pathToFileURL(resolve(partialPath)))).calculateV21;
const doc=loadHappyBirthday(input);
const right=editor.events(doc.score).filter(n=>n.hand==='R');
const twoIds=['P1.m6.e0','P1.m14.e0','P1.m18.e0'];
const eightIds=right.slice(42,55).map(n=>n.id);
const addressed=[...twoIds,...eightIds.slice(4)];
const patterns={
  TWO_FINGER_2:Object.fromEntries(twoIds.map(id=>[id,2])),
  TWO_FINGER_3:Object.fromEntries(twoIds.map(id=>[id,3])),
  TWO_FINGER_4:Object.fromEntries(twoIds.map(id=>[id,4])),
  EIGHT_A:Object.fromEntries(eightIds.slice(4).map((id,i)=>[id,Number('423211542'[i])])),
  EIGHT_B:Object.fromEntries(eightIds.slice(4).map((id,i)=>[id,Number('423211531'[i])])),
  EIGHT_C:Object.fromEntries(eightIds.slice(4).map((id,i)=>[id,Number('312311531'[i])]))
};
const modes=[['LEGACY',legacy,'63b8225d39bb69646863b3712904089a105253df'],
  ['FPA_PARTIAL',partial,'20d0b9f665780d9a5e2cf993d1666f39c2f98f8b'],['FPA_INTEGRATED',calculateV21,commit]];
const run=(calculate,revision,extra={})=>calculate(editor,doc.score,doc.manual??{},
  {...settings,commit:revision,sourceHash,diagnosticNoteIds:addressed,diagnosticRoutes:patterns,...extra});
const result={};
function extract(run,ids,prefix) {
  const trace=run.decisionTrace,hand=trace.hands.R;
  const watched=Object.fromEntries(Object.entries(hand.routeAudit??{}).filter(([label])=>label.startsWith(prefix)));
  function counts(events) {
    return events.reduce((total,event)=>({...total,[event.stage]:(total[event.stage]??0)+event.count}),{});
  }
  return {version:trace.version,commit:trace.commit,summary:trace.summary,assignments:ids.map(id=>[id,run.assignments[id]]),
    choice:trace.fpa?.hands.R?.decision??null,search:hand.search,
    checks:hand.decisionLayers.filter(row=>row.attackRefs.some(id=>ids.includes(id))),
    repeat:hand.patternOccurrences.filter(row=>ids.includes(row.at)),library:hand.libraryDecisions,
    watched:Object.fromEntries(Object.entries(watched).map(([label,data])=>[label,{...data,count:counts(data.events)}]))};
}
mkdirSync(out,{recursive:true});
for(const [label,calculate,revision] of modes) {
  const automatic=run(calculate,revision);
  result[label]={TEST002:extract(automatic,twoIds,'TWO'),TEST008:extract(automatic,eightIds,'EIGHT')};
}
// Only preceding events are fixed, never the tested fragment or its exit.
const prefix=new Map([...diagnosticConstraint(doc,'B')].slice(0,46));
const controlled=run(calculateV21,commit,{diagnosticRequired:prefix});
const fingerprint=r=>right.map(n=>r.assignments[n.id]??null);
const normal=run(calculateV21,commit);
const ablations=Object.fromEntries(['dfr','preparation','library','comparator','recovery'].map(feature=>{
  const disabled=run(calculateV21,commit,{fpaAblations:{[feature]:false}});
  return [feature,{summary:disabled.decisionTrace.summary,assignments:fingerprint(disabled),
    changed:right.filter(n=>disabled.assignments[n.id]!==normal.assignments[n.id]).map(n=>n.id),
    decision:disabled.decisionTrace.fpa.hands.R.decision,
    stats:disabled.decisionTrace.fpa.hands.R.stats}];
}));
function save(name,data){writeFileSync(join(out,name),JSON.stringify(data,null,2)+'\n');}
save('TEST-002-Decision-Trace.json',{sourceHash,versions:Object.fromEntries(Object.entries(result).map(([key,r])=>[key,r.TEST002]))});
save('TEST-008.2-Decision-Trace.json',{sourceHash,versions:Object.fromEntries(Object.entries(result).map(([key,r])=>[key,r.TEST008])),
  controlled:{frozenPriorAttacks:[...prefix.keys()],fragmentAndExitFixed:false,...extract(controlled,eightIds,'EIGHT')},
  ablations});
save('Happy-Birthday-auto.json',{sourceHash,commit,assignments:normal.assignments,outcome:diagnostics(doc,normal)});
