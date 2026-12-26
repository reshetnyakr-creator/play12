export const version = 'Play12 FE v3.0 Experimental';
export const baseline = '02c973a22eaabd3ed91fa305bcf993b4c07d113b';
export const physical = ['Комфортно','Исполнимо, но неудобно','Физически недоступно','Требуется адаптация','Не проверено'];
export const pedagogy = ['Целесообразно','Допустимо, но есть лучший вариант','Нецелесообразно','Требуется дополнительная проверка','Не проверено'];
export const unchecked = 'Не проверено';
const freeze = value=>{
  if(value && typeof value==='object' && !Object.isFrozen(value)){
    for(const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const canonicalID = value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const validFinger = finger=>Number.isInteger(finger)&&finger>=1&&finger<=5;
export const asFile = (name,data)=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url; link.download=name; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
};
export async function identity(bundle){
  const payload=JSON.stringify([bundle.origin??baseline,bundle.sourceHash,bundle.trackId,bundle.report.profile,
    bundle.report.primary.routeId,bundle.report.primary.attacks,bundle.report.primary.decisions,bundle.report.audit]);
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
export function openReference(bundle){
  const r=bundle.report,p=r?.primary;
  if(bundle.format!=='play12-review-reference/1'||!['R','L'].includes(p?.hand)||
    typeof bundle.source!=='string'||typeof bundle.trackId!=='string'||!r.profile||
    !Array.isArray(p.attacks)||!Array.isArray(p.decisions)||!Array.isArray(r.noteStructures?.groups)||
    !Array.isArray(r.audit?.boundaryChecks)||r.audit.summary.total!==p.attacks.length)
    throw Error('Нужен исходный отчёт Play12-Bricks Primary с полным набором данных.');
  const notes=new Map(), byGroup=new Map(),byStructure=new Map(),byBrick=new Map();
  for(const n of p.attacks){
    if(!canonicalID(n.id)||notes.has(n.id)||!Number.isInteger(n.key)||n.key<21||n.key>108||
      !Number.isFinite(n.onset)||!Number.isFinite(n.end)||n.end<n.onset||
      !r.noteStructures.groups[n.group]||!(n.finger==null||validFinger(n.finger)))
      throw Error('Некорректная каноническая атака '+n.id);
    notes.set(n.id,n);
    for(const [map,key] of [[byGroup,n.group],[byStructure,n.structureId],[byBrick,n.brickId]]){
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(n.id);
    }
  }
  const route=r.noteStructures.routes.find(item=>item.id===p.routeId);
  if(!route||p.attacks.some(n=>!route.candidates[n.structureId]))throw Error('Маршрут и структуры отчёта расходятся.');
  const boundaryByGroup=new Map();
  for(const b of r.audit.boundaryChecks){
    const from=b.outgoing?.[0]?.id ?? b.outgoingAttacks?.[0]?.id;
    const to=b.incoming?.[0]?.id ?? b.incomingAttacks?.[0]?.id;
    if(notes.has(from)){
      const key=notes.get(from).group;
      boundaryByGroup.set(key,{...boundaryByGroup.get(key),outgoing:b});
    }
    if(notes.has(to)){
      const key=notes.get(to).group;
      boundaryByGroup.set(key,{...boundaryByGroup.get(key),incoming:b});
    }
  }
  const byIndex=new Map(p.attacks.map((n,i)=>[n.id,i]));
  const special=new Map((p.specialExecution??[]).map(g=>[g.structureId,g]));
  const decisions=new Map(p.decisions.map(d=>[d.id,d]));
  const findings=new Map();
  for(const f of r.audit.findings??[]) for(const id of f.attackIds){
    if(!findings.has(id))findings.set(id,[]);
    findings.get(id).push(f);
  }
  freeze(bundle);
  return {bundle,notes,byIndex,byGroup,byStructure,byBrick,boundaryByGroup,findings,special,decisions,route};
}
export function selectIds(ref,id,mode,end=id){
  const n=ref.notes.get(id);
  if(!n)return [];
  if(mode==='group')return ref.byGroup.get(n.group);
  if(mode==='structure')return ref.byStructure.get(n.structureId);
  if(mode==='brick')return ref.byBrick.get(n.brickId);
  if(mode==='range'){
    const a=ref.byIndex.get(id),b=ref.byIndex.get(end);
    if(b===undefined)return [id];
    return ref.bundle.report.primary.attacks.slice(Math.min(a,b),Math.max(a,b)+1).map(n=>n.id);
  }
  return [id];
}
export function diagnostic(ref,id){
  const attack=ref.notes.get(id),report=ref.bundle.report;
  const decision=ref.decisions.get(attack.decision);
  const chosen=decision?.attempts?.find(attempt=>attempt.check.ok&&
    JSON.stringify(attempt.p.bindings)===JSON.stringify(decision.chosen?.bindings)&&
    attempt.p.source===decision.chosen?.source);
  const group=report.noteStructures.groups[attack.group];
  const position=ref.route.bricks.find(b=>b.id===attack.brickId)??null;
  return {attack,position,
    structure:ref.route.candidates[attack.structureId],decision:decision??null,
    held:group.heldFrom.map(id=>ref.notes.get(id)).filter(Boolean),
    candidatePoses:chosen?.check.poses?.filter(p=>p.group===attack.group)??[],
    transitions:ref.boundaryByGroup.get(attack.group)??{},
    brickTransitions:position?{entry:ref.boundaryByGroup.get(position.start)?.incoming??null,
      exit:ref.boundaryByGroup.get(position.end)?.outgoing??null}:{},
    candidateTransitions:chosen?.check.transitions??[],
    findings:ref.findings.get(id)??[],special:ref.special.get(attack.structureId)??null};
}
export function yellowGroups(ref,feature){
  const groups=new Map();
  const attacks=ref.bundle.report.primary.attacks;
  for(const attack of attacks.filter(n=>n.zone==='YELLOW')){
    const d=diagnostic(ref,attack.id),index=ref.byIndex.get(attack.id);
    const held=d.held.map(n=>[n.key,n.finger,n.end-attack.onset]);
    const poses=d.candidatePoses;
    const reasons=poses.filter(p=>p.zone==='YELLOW').map(p=>p.evidence??p.reasons?.map(r=>r.code)??'YELLOW');
    const transition=Object.fromEntries(Object.entries(d.transitions).map(([k,b])=>[k,{
      category:b.category,mechanism:b.selected??null,reasons:b.reasons,
      holds:(b.holds??[]).map(n=>[n.key,n.finger,n.end-b.incomingTime]),
      pairs:(b.combinations??[]).map(pair=>[pair.from.key,pair.to.key,pair.distance])
    }]));
    const neighborhood=[attacks[index-1],attacks[index+1]].map(n=>n?
      [n.key,n.finger,n.onset-attack.onset,n.end-attack.onset,n.brickId===attack.brickId]:null);
    const values={reason:reasons.length?reasons.join(' · '):'Причина зоны отдельно не указана в экспорте',
      finger:String(attack.finger),pose:'Центр '+(attack.positionCenter??'не определён')+' · клавиша '+attack.key,
      holds:held.length?held.map(n=>n[0]+'/'+(n[1]??'—')).join(', '):'Без удержаний',
      structure:attack.type,transition:Object.values(transition).map(t=>t.mechanism??t.category).join(' → ')||'Внутри кирпичика'};
    const context=JSON.stringify([values[feature],held,poses.map(p=>[p.evidence,p.witnessKeys,p.members?.map(m=>[m.key,m.finger])]),
      transition,neighborhood]);
    if(!groups.has(context))groups.set(context,{label:values[feature],ids:[]});
    groups.get(context).ids.push(attack.id);
  }
  return [...groups.values()];
}
export function blank(){
  return {fingers:{},reviews:[],special:{}};
}
export function validatedReview(ref,raw){
  if(!raw?.fingers||!Array.isArray(raw.reviews)||!raw.special)throw Error('Некорректная разметка.');
  const draft=blank();
  for(const [id,f] of Object.entries(raw.fingers)){
    if(!ref.notes.has(Number(id))||String(Number(id))!==id||!validFinger(f))throw Error('Неизвестная атака или палец.');
    draft.fingers[id]=f;
  }
  for(const r of raw.reviews){
    if(!Array.isArray(r.ids)||!r.ids.length||r.ids.some(id=>!ref.notes.has(id))||
      !physical.includes(r.physical)||!pedagogy.includes(r.pedagogy)||typeof r.comment!=='string'||r.comment.length>10000)
      throw Error('Некорректная оценка фрагмента.');
    draft.reviews.push({ids:[...new Set(r.ids)],physical:r.physical,pedagogy:r.pedagogy,comment:r.comment,checked:r.checked===true});
  }
  for(const [id,result] of Object.entries(raw.special)){
    const option=Array.from(ref.special.values()).flatMap(s=>s.options).find(v=>v.id===id);
    if(!option||option.state==='REJECTED'||!['confirmed','rejected'].includes(result))throw Error('Неизвестный вариант специального исполнения.');
    draft.special[id]=result;
  }
  return draft;
}
export function reviewStats(ref,draft){
  const reviewed=new Set(),confirmed=new Set();
  for(const r of draft.reviews)for(const id of r.ids)
    if(r.checked||r.physical!==unchecked||r.pedagogy!==unchecked)reviewed.add(id);
  for(const [id,choice] of Object.entries(draft.special)){
    if(choice!=='confirmed')continue;
    for(const s of ref.special.values())if(s.options.some(o=>o.id===id))confirmed.add(s.structureId);
  }
  return {reviewed:reviewed.size,unreviewed:ref.notes.size-reviewed.size,comments:draft.reviews.filter(r=>r.comment.trim()).length,
    confirmedAdaptations:confirmed.size,adaptations:ref.special.size,changed:Object.keys(draft.fingers).length};
}
export function exportReview(ref,draft){
  const {bundle}=ref, r=bundle.report;
  return {format:'play12-fingering-review/1',reference:bundle.identity,engine:{version,commit:bundle.origin??null},
    title:bundle.title,hand:r.primary.hand,trackId:bundle.trackId,sourceHash:bundle.sourceHash,profile:r.profile,route:r.primary.routeId,
    original:r.primary.attacks.map(n=>({id:n.id,finger:n.finger,zone:n.zone})),
    expert:r.primary.attacks.map(n=>({id:n.id,finger:draft.fingers[n.id]??n.finger})),
    review:draft,statistics:reviewStats(ref,draft),diagnostics:r};
}
export function importReview(ref,input){
  if(input.format!=='play12-fingering-review/1'||input.reference!==ref.bundle.identity||
    input.sourceHash!==ref.bundle.sourceHash||input.hand!==ref.bundle.report.primary.hand)
    throw Error('Разметка относится к другому исходному расчёту. Откройте соответствующую композицию и руку.');
  return validatedReview(ref,input.review);
}
