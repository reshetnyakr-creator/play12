const Primary=globalThis.Play12BrickPrimary;
let primaryResult=null, primaryAudit=null, primaryIssues=new Map();
const primaryFingerToggle=()=>el('principalFingers').checked;
const primaryIssueToggle=()=>el('principalIssues').checked;
const primaryCategory={PHYSICAL:'Физическое нарушение',PEDAGOGY:'Педагогическое отклонение',COMFORT:'Жёлтая зона',
  UNASSIGNED:'Без назначения',SPECIAL_EXECUTION:'Требуется особое исполнение',TRANSITION:'Переход требует проверки'};
function analyzePrimary() {
  trReport=Primary.beginnerTransitionMap(trReport);
  const settings={ms:msReport,transitions:trReport,physical:Primary.makePrimaryGeometry(profile,msReport.hand),
    library:Primary.library,patterns:data.reps};
  primaryResult=Primary.assignPrimaryFingering(settings);
  primaryAudit=Primary.auditPrimaryFingering({...settings,primary:primaryResult});
  primaryIssues=new Map();
  for(const f of primaryAudit.findings)for(const id of f.attackIds){
    if(!primaryIssues.has(id))primaryIssues.set(id,[]);
    primaryIssues.get(id).push(f);
  }
  el('principalDetail').textContent='Выберите атаку на нотной карте.';
  el('principalLookup').value='';
  renderPrimarySummary();
}
function renderPrimarySummary(){
  if(!primaryAudit)return;
  const s=primaryAudit.summary;
  el('principalSummary').textContent='Основной маршрут · '+s.assigned+'/'+s.total+' назначено ('+
    (100*s.coverage).toFixed(1)+' %) · '+s.problemAttacks+' атак с замечаниями · '+s.library+
    ' библиотечных · '+s.individual+' индивидуальных';
}
function showPrimaryAttack(id,scrollToPanel=false){
  const n=primaryResult?.attacks.find(n=>String(n.id)===String(id));
  if(!n){el('principalDetail').textContent='Атака с таким ID не найдена.';return;}
  const decision=primaryResult.decisions[n.decision-1];
  const issues=primaryIssues.get(n.id)??[];
  const box=el('principalDetail');
  box.replaceChildren(make('strong','Атака '+id+' · '+name(n.key)+' · '+n.brickId+' · '+n.type),
    make('p',n.finger==null?'Без назначения · '+n.reason:'Палец '+n.finger+' · '+n.zone+' · '+n.source),
    make('p',issues.map(i=>primaryCategory[i.category]).filter((v,i,a)=>a.indexOf(v)===i).join(' · ')||'Замечаний нет.'));
  const json=make('details');json.open=true;
  json.append(make('summary','Фильтры, кандидаты и замечания'),make('pre',JSON.stringify({attack:n,decision,issues},null,2)));
  box.append(json);
  el('principalLookup').value=id;
  if(scrollToPanel)box.scrollIntoView({block:'nearest'});
}
function renderPrimaryNotes(svg,scroll){
  if(activeRoute!==0||!primaryResult)return;
  const byGroup=new Map();
  for(const n of primaryResult.attacks){
    if(!byGroup.has(n.group))byGroup.set(n.group,[]);
    byGroup.get(n.group).push(n);
  }
  const cursor=new Map();
  const labels=sv('g',{class:'primaryNoteOverlay','pointer-events':'none'});
  svg.querySelectorAll('.scoreNote').forEach(rect=>{
    const index=Number(rect.dataset.group),offset=cursor.get(index)??0;
    cursor.set(index,offset+1);
    const n=byGroup.get(index)?.[offset];
    if(!n)return;
    const x=Number(rect.getAttribute('x')),y=Number(rect.getAttribute('y'));
    const w=Number(rect.getAttribute('width'));
    const problems=primaryIssues.get(n.id)??[];
    rect.setAttribute('tabindex','0');
    rect.setAttribute('role','button');
    rect.setAttribute('data-attack',String(n.id));
    rect.setAttribute('aria-label','Атака '+n.id+' · '+name(n.key)+' · '+(n.finger??'без пальца'));
    rect.addEventListener('click',()=>showPrimaryAttack(n.id,true));
    rect.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();showPrimaryAttack(n.id,true);}});
    if(primaryIssueToggle()&&problems.length){
      const severe=problems.some(p=>['PHYSICAL','SPECIAL_EXECUTION','UNASSIGNED'].includes(p.category));
      labels.append(sv('rect',{x,y,width:w,height:17,rx:2,fill:'none',stroke:severe?'#d41234':'#ffbf31',
        'stroke-width':severe?2.8:2,'data-audit':severe?'critical':'warning'}));
    }
    if(primaryFingerToggle()&&n.finger!=null)
      labels.append(sv('text',{x:x+Math.min(13,Math.max(3,w/2)),y:y+13,fill:'white',stroke:'#273446',
        'stroke-width':2,'paint-order':'stroke','font-size':13,'font-weight':700,'data-finger':n.finger},String(n.finger)));
  });
  svg.append(labels);
}
for(const key of ['principalFingers','principalIssues'])el(key).onchange=()=>{if(data)renderScore(data.routes[activeRoute]);};
el('principalOpen').onclick=()=>showPrimaryAttack(el('principalLookup').value.trim());
el('principalLookup').onkeydown=e=>{if(e.key==='Enter')showPrimaryAttack(e.target.value.trim());};
