import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {assignPrimaryFingering,auditPrimaryFingering} from './primary-fingering.mjs';
import {makePrimaryGeometry,controlRightSequentialAccess} from './primary-geometry.mjs';
import {primaryLibrary} from './primary-library.mjs';

const [input,out]=process.argv.slice(2);
const manifest=JSON.parse(readFileSync(join(input,'manifest.json')));
mkdirSync(out,{recursive:true});
const stable=x=>JSON.stringify(x,(key,value)=>key==='elapsedMs'?undefined:value);
const total=[];
for(const row of manifest){
  const bundle=JSON.parse(readFileSync(join(input,row.hands.R)));
  const {report}=bundle;
  const settings={ms:report.noteStructures,transitions:report.transitions,library:primaryLibrary(),
    physical:makePrimaryGeometry(controlRightSequentialAccess(report.profile),report.primary.hand),patterns:report.repeats};
  const frozen=stable([settings.ms.routes,settings.ms.groups,settings.transitions]);
  const base=assignPrimaryFingering({...settings,rules:report.primary.rules});
  assert.equal(stable(base),stable(report.primary),'Base primary mismatch: '+row.title);
  const baseAudit=auditPrimaryFingering({...settings,primary:base});
  assert.equal(stable(baseAudit),stable(report.audit),'Base audit mismatch: '+row.title);
  const primary=assignPrimaryFingering(settings);
  const audit=auditPrimaryFingering({...settings,primary});
  assert.equal(frozen,stable([settings.ms.routes,settings.ms.groups,settings.transitions]));
  assert.equal(primary.attacks.length,row.count);
  assert.equal(audit.summary.assigned,baseAudit.summary.assigned);
  assert.equal(audit.summary.byCategory.PHYSICAL.findings,baseAudit.summary.byCategory.PHYSICAL.findings);
  assert.equal(audit.summary.byCategory.PEDAGOGY.findings,baseAudit.summary.byCategory.PEDAGOGY.findings);
  assert.equal(stable(primary.specialExecution),stable(base.specialExecution));
  const before=base.attacks.map(({id,key,onset,end,brickId,structureId})=>[id,key,onset,end,brickId,structureId]);
  assert.equal(stable(primary.attacks.map(({id,key,onset,end,brickId,structureId})=>[id,key,onset,end,brickId,structureId])),stable(before));
  const comparison=base.attacks.map((n,i)=>({id:n.id,key:n.key,brickId:n.brickId,type:n.type,before:n.finger,
    after:primary.attacks[i].finger,zoneBefore:n.zone,zoneAfter:primary.attacks[i].zone,
    decision:primary.attacks[i].decision}));
  const changed=comparison.filter(n=>n.before!==n.after||n.zoneBefore!==n.zoneAfter);
  const stats={id:row.id,title:row.title,count:row.count,assigned:audit.summary.assigned,changed:changed.length,
    physical:audit.summary.byCategory.PHYSICAL.findings,
    specialized:changed.filter(a=>!['MS01','MS09','MS12'].includes(a.type)).length,
    greenBefore:baseAudit.summary.byZone.GREEN,greenAfter:audit.summary.byZone.GREEN,
    yellowBefore:baseAudit.summary.byZone.YELLOW,yellowAfter:audit.summary.byZone.YELLOW,
    transferBoundaries:audit.boundaryChecks.filter(b=>b.selected==='TR01').length,
    preferred:primary.decisions.filter(d=>d.preferences?.some(p=>p.status==='GEOMETRIC_PREFERENCE')).length,
    relationChanges:audit.boundaryChecks.flatMap((b,i)=>b.selected!==baseAudit.boundaryChecks[i].selected?
      [{id:b.id,before:baseAudit.boundaryChecks[i].selected,after:b.selected}]:[]),
    baseMs:base.elapsedMs,experimentalMs:primary.elapsedMs};
  total.push(stats);
  writeFileSync(join(out,row.id+'-comparison.json'),JSON.stringify({stats,comparison,changed,
    boundariesBefore:baseAudit.boundaryChecks,boundariesAfter:audit.boundaryChecks,
    decisions:primary.decisions.filter(d=>d.attempts.some(a=>a.check.tr01?.length))}));
  writeFileSync(join(out,row.id+'-reference.json'),JSON.stringify({...bundle,identity:null,
    report:{...report,primary,audit}}));
  console.log(JSON.stringify(stats));
}
writeFileSync(join(out,'summary.json'),JSON.stringify(total,null,2));
