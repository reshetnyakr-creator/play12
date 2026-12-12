// FPA evidence is scoped to actual musical targets. Criterion values are
// ordered observations; they are never combined into a weighted sum.
export const criteriaIds=['K01','K02','K03','K04','K05','K06','K07','K08','K09'];
const observation=(id,criteria,source,value)=>({id,criteria,source,value});
const shapeKey=shape=>shape.map(n=>[n.key,n.finger].join(':')).sort().join(',');
const includes=(a,b)=>a?.includes?.(b);

export function movementFacts(node,options) {
  const {records,motion,quality,physical}=node;
  const scope=records.map(n=>n.id).join('+');
  const fact=(id,criteria,source,value)=>observation(scope+':'+id,criteria,source,value);
  const transition=motion.selected;
  const readiness=node.preparedForAttack;
  const skill=transition?.skillId??transition?.TR;
  const familiar=options.preferenceProfile?.knownConfigurations;
  const knownSkills=options.skillProfile?.mastered;
  const skillInventory=options.skillProfile?.newSkills;
  const learned=skill&&includes(knownSkills,skill)?0:skill&&includes(skillInventory,skill)?1:null;
  const continuity=transition?.evidence?.continuity;
  return [
    fact('contact-comfort',['K01'],'HAND_PROFILE',physical.unknown?null:(physical.discomfort??0)),
    fact('position-comfort',['K01'],'HAND_PROFILE',motion.fit?.status==='UNKNOWN'||quality?.positionalUnknown?
      null:(quality?.positionalDiscomfort??0)),
    fact('actions',['K02'],'CHECKED_MOVEMENT',transition?.applicability==='UNKNOWN'?null:
      Number(Boolean(transition))+Number(Boolean(node.substitution))+Number(Boolean(readiness?.motion&&readiness.motion!=='RETAIN'))+
      (quality?.sameFingerRelocation&&!transition?1:0)),
    fact('familiarity',['K03'],'PREFERENCE_PROFILE',familiar?Number(!includes(familiar,shapeKey(node.shape))):null),
    fact('time',['K04'],'TRANSITION_MODEL',Number.isFinite(transition?.evidence?.marginSeconds)?
      -transition.evidence.marginSeconds:null),
    fact('skill',['K05'],'SKILL_PROFILE',learned),
    fact('readiness',['K06'],'READY_AT_TARGET',readiness?.status==='PASS'?0:readiness?.status==='FAIL'?1:null),
    fact('joint-exit',['K07'],'VERIFIED_CONTINUATION',continuity==='CONTINUOUS'?0:continuity==='RECONFIGURED'?1:null)
  ];
}

export function routeEvidence(path,options) {
  const facts=path.flatMap(node=>movementFacts(node,options));
  const repeats=new Map();
  for(const node of path) {
    const p=node.pattern;
    if(!p||p.count<2)continue;
    const key=p.key+'#'+p.phase;
    const group=repeats.get(key)??[];
    group.push({effect:node.motion.effect,known:!node.motion.unknown&&
      node.motion.fit?.status==='COMPATIBLE'&&node.picked.length===node.records.length,count:p.count});
    repeats.set(key,group);
  }
  for(const [id,group] of repeats) facts.push(observation('repeat:'+id,['K08'],'CHECKED_REPEAT_EFFECT',
    group.length===group[0].count&&group.every(row=>row.known)?
      Number(new Set(group.map(row=>row.effect)).size>1):null));
  const skills=new Set(path.flatMap(n=>[n.motion.selected?.skillId??n.motion.selected?.TR,n.substitution?.TR].filter(Boolean)));
  // A route's unique skills are one observation. Do not count K05 as a
  // second vote for the same inventory when evaluating learning load.
  const mastered=options.skillProfile?.mastered,newSkills=options.skillProfile?.newSkills;
  const known=mastered&&newSkills&&[...skills].every(s=>mastered.includes(s)||newSkills.includes(s));
  if(known) {
    facts.push(observation('learning-load',['K05','K09'],'UNIQUE_SKILL_INVENTORY',
      [...skills].filter(s=>newSkills.includes(s)&&!mastered.includes(s)).length/Math.max(1,skills.size)));
  } else facts.push(observation('learning-load',['K09'],'UNIQUE_SKILL_INVENTORY',null));
  return {facts:known?facts.filter(f=>!f.id.endsWith(':skill')):facts,
    scope:path.flatMap(n=>n.records.map(r=>r.id)),coverage:path.reduce((n,s)=>n+s.picked.length,0),
    locks:path.reduce((n,s)=>n+s.records.filter(r=>r.lock!=null&&r.finger!==r.lock).length,0),
    open:path.some(s=>s.motion.unknown||s.substitution?.status==='UNKNOWN'||s.physical.unknown),
    substitutions:path.some(s=>s.substitution),path};
}

export function compareRouteEvidence(a,b) {
  const criteria=Object.fromEntries(criteriaIds.map(k=>[k,{status:'NOT_APPLICABLE',sources:[],facts:[],known:0,open:0}]));
  if(a.scope.length!==b.scope.length||a.scope.some((id,i)=>id!==b.scope[i]))
    return {status:'INCOMPARABLE',direction:0,criteria,reason:'DIFFERENT_HORIZON'};
  const counterparts=new Map(b.facts.map(f=>[f.id,f]));
  const seen=new Set();
  const directions=new Set();
  function add(f,peer) {
    if (seen.has(f.id)) return;
    seen.add(f.id);
    const unknown=f.value==null||peer?.value==null;
    const direction=unknown?null:Math.sign(peer.value-f.value);
    if(direction) directions.add(direction);
    for(const k of new Set([...f.criteria,...(peer?.criteria??[])])){
      const entry=criteria[k];
      if(!entry.sources.includes(f.source))entry.sources.push(f.source);
      if(direction!==0&&entry.facts.length<8)entry.facts.push({id:f.id,left:f.value??null,right:peer?.value??null});
      if(unknown)entry.open++;else entry.known++;
      if(unknown){if(entry.status==='NOT_APPLICABLE'||entry.status==='EQUIVALENT')entry.status='UNKNOWN';continue;}
      const step=direction>0?'BETTER':direction<0?'WORSE':'EQUIVALENT';
      if(entry.status==='CONFLICT')continue;
      if(entry.status==='BETTER'&&step==='WORSE'||entry.status==='WORSE'&&step==='BETTER')entry.status='CONFLICT';
      else if(step!=='EQUIVALENT'||entry.status==='NOT_APPLICABLE')entry.status=step;
    }
  }
  for(const f of a.facts) add(f,counterparts.get(f.id));
  for(const f of b.facts) if(!seen.has(f.id)) add({...f,value:null},f);
  const open=a.open||b.open||Object.values(criteria).some(x=>x.open>0);
  const conflict=directions.size>1;
  const direction=directions.size===1?[...directions][0]:0;
  return {status:conflict?'INCOMPARABLE':direction?open?'PROVISIONAL_PREFERENCE':'CONFIRMED_PREFERENCE':
    open?'INCOMPARABLE':'COMPARABLE',direction,criteria,reason:conflict?'OPPOSING_EVIDENCE':open?'OPEN_CHECKS':null};
}

export function pickFpaRoute(routes,{compare=true,library=true}={}) {
  const locks=Math.min(...routes.map(r=>r.locks));
  const coverage=Math.max(...routes.filter(r=>r.locks===locks).map(r=>r.coverage));
  let pool=routes.filter(r=>r.locks===locks&&r.coverage===coverage);
  if(pool.some(r=>!r.substitutions)) pool=pool.filter(r=>!r.substitutions);
  const comparisons=[];
  const losers=new Set();
  if(compare) for(let i=0;i<pool.length;i++)for(let j=i+1;j<pool.length;j++){
    const left=pool[i],right=pool[j],comparison=compareRouteEvidence(left,right);
    comparisons.push({left:left.id,right:right.id,...comparison});
    if(comparison.direction) losers.add(comparison.direction>0?right.id:left.id);
  }
  const frontier=pool.filter(r=>!losers.has(r.id));
  const remaining=frontier.length?frontier:pool;
  // A comparison on a different or unfinished horizon is not a refutation.
  const considered=library?remaining.filter(r=>r.templateCount>0):[];
  const coverages=new Set(considered.map(r=>r.templateScope));
  const byPolicy=considered.length&&coverages.size===1?
    considered.reduce((best,route)=>route.templateRank<best.templateRank?route:best):null;
  const single=remaining.length===1?remaining[0]:null;
  const selected=byPolicy??single??remaining[0];
  const comparative=comparisons.filter(c=>
    c.direction===1&&c.left===selected.id||c.direction===-1&&c.right===selected.id);
  const reason=byPolicy&&remaining.length>1?'DEFAULT_BY_POLICY':comparative.length?comparative.every(c=>c.status==='CONFIRMED_PREFERENCE')?
    'CONFIRMED_PREFERENCE':'PROVISIONAL_PREFERENCE':byPolicy?'DEFAULT_BY_POLICY':'TECHNICAL_FALLBACK';
  return {selected:selected.id,reason,rule:byPolicy?'FE19_CONTEXTUAL_LIBRARY_PRIORITY':null,
    tieBreak:remaining.length>1?'RETAINED_ORDER_WITHOUT_STRICT_WINNER':null,
    alternatives:remaining.filter(r=>r!==selected).map(r=>r.id),comparisons,
    supersededTemplates:pool.filter(route=>route.templateCount&&comparative.some(c=>
      c.left===route.id||c.right===route.id)).map(route=>({route:route.id,templates:route.templates}))};
}
