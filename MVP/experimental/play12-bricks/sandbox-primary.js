const Primary=globalThis.Play12BrickPrimary;
let primaryResult=null, primaryAudit=null, primaryIssues=new Map();
let primarySettings=null, primarySelections={};
const primaryFingerToggle=()=>el('principalFingers').checked;
const primaryIssueToggle=()=>el('principalIssues').checked;
const primaryCategory={PHYSICAL:'Физическое нарушение',PEDAGOGY:'Педагогическое отклонение',COMFORT:'Жёлтая зона',
  UNASSIGNED:'Без назначения',SPECIAL_EXECUTION:'Требуется особое исполнение',TRANSITION:'Переход требует проверки'};
function analyzePrimary() {
  trReport=Primary.beginnerTransitionMap(trReport);
  primarySelections={};
  primarySettings={ms:msReport,transitions:trReport,physical:Primary.makePrimaryGeometry(profile,msReport.hand),
    library:Primary.library,patterns:data.reps};
  primaryResult=Primary.assignPrimaryFingering(primarySettings);
  refreshPrimaryAudit();
  el('principalDetail').textContent='Выберите атаку на нотной карте.';
  el('principalLookup').value='';
}
function refreshPrimaryAudit(){
  primaryAudit=Primary.auditPrimaryFingering({...primarySettings,primary:primaryResult,selections:primarySelections});
  primaryIssues=new Map();
  for(const f of primaryAudit.findings)for(const id of f.attackIds){
    if(!primaryIssues.has(id))primaryIssues.set(id,[]);
    primaryIssues.get(id).push(f);
  }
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
  const special=primaryResult.specialExecution.find(s=>s.structureId===n.structureId);
  if(special)renderSpecialExecution(box,special,n.id);
  const json=make('details');json.open=true;
  json.append(make('summary','Фильтры, кандидаты и замечания'),make('pre',JSON.stringify({attack:n,decision,issues,special},null,2)));
  box.append(json);
  el('principalLookup').value=id;
  if(scrollToPanel)box.scrollIntoView({block:'nearest'});
}
function renderSpecialExecution(box,special,attackId){
  const warning=make('p',special.warning);
  warning.className='specialWarning';
  warning.setAttribute('role','status');
  box.append(warning);
  const selection=primaryAudit.selectionResults.find(s=>s.structureId===special.structureId);
  const labels={VERIFIED:'Проверено по модели',NEEDS_VERIFICATION:'Требует проверки',REJECTED:'Отклонено'};
  for(const option of special.options.filter(o=>o.state!=='REJECTED')){
    const row=make('div');
    row.className='specialOption';
    row.append(make('strong',option.code+' · '+labels[option.state]),
      make('p',option.attacks.map(a=>name(a.key)+' ('+a.finger+')').join(' → ')));
    if(option.state==='VERIFIED'){
      const chosen=selection?.status==='SPECIAL_SELECTED'&&selection.requested===option.id;
      const button=make('button',chosen?'Отменить выбор':'Выбрать вариант');
      button.onclick=()=>{
        if(chosen)delete primarySelections[special.structureId];
        else primarySelections[special.structureId]=option.id;
        refreshPrimaryAudit();
        if(primaryAudit.selectionResults.some(s=>s.selectionRejected)){
          delete primarySelections[special.structureId];
          refreshPrimaryAudit();
          showPrimaryAttack(attackId);
          el('principalDetail').append(make('p','Вариант несовместим с выбранными адаптациями.'));
          return;
        }
        renderScore(data.routes[activeRoute]);
        showPrimaryAttack(attackId);
      };
      row.append(button);
    }
    box.append(row);
  }
  if(!special.options.some(o=>o.state==='VERIFIED'))box.append(make('p','Проверенных вариантов пока нет.'));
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
    const special=primaryResult.specialExecution.find(s=>s.structureId===n.structureId);
    if(special){
      rect.setAttribute('data-special-execution','true');
      rect.append(sv('title',{},special.warning));
      labels.append(sv('text',{x:x+2,y:y+13,fill:'#fff',stroke:'#9d3e12','stroke-width':2,
        'paint-order':'stroke','font-size':12,'font-weight':700,'data-special-marker':'true'},'!'));
    }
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
