import {asFile,blank,diagnostic,exportReview,identity,importReview,openReference,pedagogy,physical,
  reviewStats,selectIds,unchecked,validatedReview,yellowGroups} from './model.mjs';
import {attachSource,projection} from './editor-bridge.mjs';
import {importedReferences,keepReference} from './review-store.mjs';

const $=id=>document.getElementById(id);
const editor=window.Play12Editor;
const appLayers=['Play12','FE','PP','MS','TR','Comfort','SE','Review'];
const names=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
const keyName=key=>names[key%12]+(Math.floor(key/12)-1);
const status=(message,error=false)=>{
  $('status').textContent=message;
  $('status').dataset.error=String(error);
};
const element=(tag,text)=>{
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  return el;
};
const option=(label,value)=>new Option(label,value);
function buttons(label,fn){
  const button=element('button',label);
  button.type='button';
  button.onclick=fn;
  return button;
}
function jsonDetails(title,data){
  const details=element('details'), summary=element('summary',title);
  details.append(summary);
  details.addEventListener('toggle',()=>{
    if(details.open&&!details.querySelector('pre'))details.append(element('pre',JSON.stringify(data,null,2)));
  });
  return details;
}
function disableSection(value){
  for(const node of document.querySelectorAll('#workspace input, #workspace select, #workspace button, #workspace textarea')){
    if(!['source','primary','register'].includes(node.id))node.disabled=value;
  }
}
let catalog=[],privateEntries=new Map(),ref=null,bridge=null,draft=blank(),undo=[],selected=null;
let loadNumber=0,controller=null,observer=null,marksQueued=false,storageKey=null;
let yellow=[],yellowIndex=0;
const layers=new Set(['Play12','FE']);
for(const label of appLayers){
  const node=element('label'),input=element('input');
  input.type='checkbox';input.checked=layers.has(label);input.id='layer-'+label;
  input.onchange=()=>{
    if(input.checked)layers.add(label);else layers.delete(label);
    if(label==='FE')refreshField();
    drawMarks();
  };
  node.append(input,label);$('layers').append(node);
}
$('physical').replaceChildren(...physical.map(value=>option(value,value)));
$('pedagogy').replaceChildren(...pedagogy.map(value=>option(value,value)));
$('physical').value=$('pedagogy').value=unchecked;
for(let finger=1;finger<=5;finger++)$('fingers').append(buttons(String(finger),()=>applyFinger(finger)));

function originalOrExpert(){
  return projection(ref,bridge,draft,$('version').value,layers.has('FE'));
}
function updateCatalog(){
  $('composition').replaceChildren(...catalog.map(row=>option(row.title,row.id)));
}
function currentIds(){
  return ref?selectIds(ref,selected,$('scope').value,Number($('end').value)):[];
}
function keyText(n){return '#'+n.id+' · '+keyName(n.key);}
function formatAttack(n){
  return keyText(n)+' · '+n.type+' · '+(n.finger??'—');
}
function setNoteOptions(){
  const notes=[...ref.notes.values()];
  for(const id of ['attack','end'])$(id).replaceChildren(...notes.map(n=>option(formatAttack(n),n.id)));
  $('attack').value=$('end').value=selected;
}
function saveDraft(){
  try{
    localStorage.setItem(storageKey,JSON.stringify(draft));
    status(ref.bundle.title+' · изменения сохранены в этом браузере');
  }catch(error){
    status('Локальное сохранение недоступно. Экспортируйте открытую разметку. '+error.message,true);
  }
}
function change(next){
  undo.push(draft);
  draft=validatedReview(ref,next);
  saveDraft();
  renderState();
}
function applyFinger(finger,ids=selected==null?[]:[selected]){
  if(!ids.length)return;
  const fingers={...draft.fingers};
  for(const id of ids){
    if(finger==null||finger===ref.notes.get(id).finger)delete fingers[id];
    else fingers[id]=finger;
  }
  $('version').value='expert';
  change({...draft,fingers});
  refreshField();
}
function renderStats(){
  const m=ref.bundle.report.audit.summary,s=reviewStats(ref,draft);
  const items=[
    ['Всего атак',m.total],['Стандартных назначений',m.assigned],['Зелёных по модели FE',m.byZone.GREEN??0],
    ['Жёлтых по модели FE',m.byZone.YELLOW??0],['Атаки специального исполнения',m.byCategory.SPECIAL_EXECUTION?.attacks??0],
    ['Экспертная проверка',s.reviewed+' / '+m.total+' · '+Math.round(100*s.reviewed/m.total)+'%'],
    ['Комментарии',s.comments],['Подтверждённые адаптации',s.confirmedAdaptations+' / '+s.adaptations]
  ];
  $('statistics').replaceChildren(...items.map(([label,value])=>{
    const row=element('div');row.className='stat';
    row.append(element('strong',value),element('span',label));
    return row;
  }));
}
function renderState(){
  if(!ref)return;
  renderStats();
  renderSelection();
  drawMarks();
}
function renderFragmentFingers(ids){
  const host=$('fragment-fingers');
  host.replaceChildren();
  if(ids.length<2)return;
  const list=element('details');
  list.append(element('summary','Пальцы в выбранном фрагменте'));
  const rows=element('div');
  rows.className='fragment-rows';
  list.addEventListener('toggle',()=>{
    if(!list.open||rows.childElementCount)return;
    for(const id of ids){
      const attack=ref.notes.get(id);
      const row=element('label');
      const picker=element('select');
      const original=attack.finger;
      picker.replaceChildren(option('FE · '+(original??'—'),''),...[1,2,3,4,5].map(f=>option(String(f),f)));
      picker.value=draft.fingers[id]??'';
      picker.onchange=()=>{
        applyFinger(picker.value?Number(picker.value):null,[id]);
      };
      row.append(keyText(attack),picker);
      rows.append(row);
    }
  });
  list.append(rows);
  host.append(list);
}
function renderSelection(){
  if(selected==null)return;
  const ids=currentIds(),d=diagnostic(ref,selected);
  const n=d.attack;
  const current=draft.fingers[selected]??n.finger;
  $('selected').textContent=ids.length+' атак в выборе · FE '+(n.finger??'—')+' · эксперт '+(current??'—');
  renderFragmentFingers(ids);
  $('undo').disabled=!undo.length;
  $('end-label').hidden=$('scope').value!=='range';
  const reviewRows=draft.reviews.flatMap((review,index)=>review.ids.some(id=>ids.includes(id))?[[review,index]]:[]);
  $('reviews').replaceChildren(...reviewRows.map(([review,index])=>{
    const card=element('div');
    card.append(element('p',[review.ids.length+' атак',review.physical,review.pedagogy,review.comment].filter(Boolean).join(' · ')),
      buttons('Удалить оценку',()=>change({...draft,reviews:draft.reviews.filter((_,i)=>i!==index)})));
    return card;
  }));
  const holder=$('diagnostics');
  const held=d.held.map(note=>keyName(note.key)+' / '+(note.finger??'—'));
  holder.replaceChildren(
    element('p',keyText(n)+' · '+n.onset+' чв · длительность '+n.duration+' чв'),
    element('p',(n.brickId??'—')+' · центр '+(n.positionCenter==null?'—':keyName(n.positionCenter))+' · '+n.type),
    element('p','Палец FE '+(n.finger??'—')+' · '+(n.zone??'зона отсутствует')+' · '+(n.algorithm??n.reason??'—')),
    element('p','Удержания: '+(held.join(', ')||'нет')),
    jsonDetails('Кандидаты, правила и библиотечная строка',d.decision),
    jsonDetails('Позиция, структура, контакты и конфигурации',Object.fromEntries(
      ['position','structure','held','candidatePoses'].map(key=>[key,d[key]]))),
    jsonDetails('Переходы и замечания аудита',{transitions:d.transitions,brickTransitions:d.brickTransitions,candidateTransitions:d.candidateTransitions,findings:d.findings})
  );
  if(d.special&&$('special').value!==n.structureId){
    $('special').value=n.structureId;
    renderSpecial();
  }
}
function jump(id,{seek=true}={}){
  if(!ref?.notes.has(id))return;
  selected=id;
  $('attack').value=id;
  if($('scope').value!=='range')$('end').value=id;
  if(seek&&controller){
    const event=bridge.native.get(bridge.eventByAttack.get(id));
    const at=Number(new editor.Q(event.fermataPerformance?.attack??event.arpeggioPerformance?.attack??event.editor_onset_q));
    controller.playback.seek(at);
  }
  renderSelection();
  drawMarks();
}
function drawMarks(){
  const doc=$('field').contentDocument;
  if(!doc?.body||!controller||!ref)return;
  doc.body.classList.toggle('review-hide-play12',!layers.has('Play12'));
  const selectedIds=new Set(currentIds()), reviewed=new Set(draft.reviews.flatMap(r=>r.ids));
  for(const g of doc.querySelectorAll('#play12-score g[data-event-id]')){
    const id=bridge.attackByEvent.get(g.dataset.eventId), n=ref.notes.get(id);
    if(!n)continue;
    g.querySelectorAll('.expert-layer').forEach(mark=>mark.remove());
    g.dataset.expertSelected=String(layers.has('Review')&&selectedIds.has(id));
    const block=g.querySelector('rect');
    if(!block)continue;
    const boundaries=ref.boundaryByGroup.get(n.group);
    const labels=[
      ['PP',n.brickId],['MS',n.type],
      ['TR',boundaries?Object.values(boundaries).map(b=>b.selected??(b.category?.startsWith('CONFIRMED')?'TR':'TR?')).join('/'):''],
      ['Comfort',n.zone==='GREEN'?'З':n.zone==='YELLOW'?'Ж':null],
      ['SE',ref.special.has(n.structureId)?'SE':null],
      ['Review',reviewed.has(id)||draft.fingers[id]?'✓':null]
    ];
    let x=Number(block.getAttribute('x'))+2;
    const y=Number(block.getAttribute('y'))+8;
    for(const [type,label] of labels){
      if(!layers.has(type)||!label)continue;
      const mark=doc.createElementNS('http://www.w3.org/2000/svg','text');
      mark.setAttribute('class','expert-layer layer-'+type);
      mark.setAttribute('x',x);
      mark.setAttribute('y',y);
      mark.setAttribute('data-zone',n.zone??'');
      mark.textContent=label;
      g.append(mark);
      x+=Math.max(11,label.length*6);
    }
  }
}
function queueMarks(){
  if(marksQueued)return;
  marksQueued=true;
  requestAnimationFrame(()=>{marksQueued=false;drawMarks();});
}
function refreshField(){
  if(!controller||!ref)return;
  controller.refresh(originalOrExpert());
  drawMarks();
}
async function mountField(number){
  const doc=originalOrExpert();
  await editor.Store.put(doc);
  if(number!==loadNumber)return;
  const frame=$('field');
  frame.src='/ru/MVP/main/?composition='+encodeURIComponent(doc.id);
  for(let i=0;i<750;i++){
    await new Promise(resolve=>setTimeout(resolve,80));
    if(number!==loadNumber)return;
    const win=frame.contentWindow;
    if(win.play12MainController?.document?.id!==doc.id||!win.play12Main)continue;
    const inner=frame.contentDocument;
    controller=win.play12MainController;
    const style=inner.createElement('link');
    style.rel='stylesheet';style.href=new URL('field.css',location.href).href;
    inner.head.append(style);
    // Keep the production player's coordinate origin fixed to the reviewed score.
    // The local review launcher isolates this origin from the working site.
    const suppress=event=>{
      if(event.target.closest?.('#choose-zero,#onboarding-choose-zero,#zero-chooser')){
        event.preventDefault();event.stopImmediatePropagation();
      }
    };
    inner.addEventListener('click',suppress,true);
    inner.addEventListener('keydown',suppress,true);
    for(const target of inner.querySelectorAll('#choose-zero,#onboarding-choose-zero')){
      target.setAttribute('disabled','');
      target.setAttribute('title','Тональность исходного расчёта');
    }
    win.play12Main.select=eventId=>jump(bridge.attackByEvent.get(eventId),{seek:false});
    observer=new MutationObserver(records=>{
      if(records.some(changes=>Array.from(changes.addedNodes).some(node=>node.nodeName==='svg'||node.nodeName==='g')))
        queueMarks();
    });
    observer.observe(inner.getElementById('play12-score'),{childList:true,subtree:true});
    controller.playback.setPracticeSettings({
      practiceLeftHandEnabled:ref.bundle.report.primary.hand==='L',practiceRightHandEnabled:ref.bundle.report.primary.hand==='R'
    });
    drawMarks();
    return;
  }
  throw Error('Штатный проигрыватель Play12 не успел загрузиться.');
}
function renderYellow(){
  yellow=yellowGroups(ref,$('group').value);
  yellowIndex=0;
  $('yellow-group').replaceChildren(...yellow.map((g,i)=>option(g.label+' · '+g.ids.length,i)));
  renderYellowAttacks();
}
function renderYellowAttacks(){
  const group=yellow[$('yellow-group').selectedIndex];
  $('yellow-attack').replaceChildren(...(group?.ids??[]).map(id=>option(formatAttack(ref.notes.get(id)),id)));
  $('yellow-prev').disabled=$('yellow-next').disabled=!yellow.length;
}
function goSpecial(){
  const spec=ref.special.get($('special').value);
  renderSpecial();
  if(spec)jump(spec.attackIds[0]);
}
function renderSpecial(){
  const box=$('special-panel'), spec=ref.special.get($('special').value);
  box.replaceChildren();
  if(!spec){box.append(element('p','Нет многозвучий с запросом адаптации.'));return;}
  box.append(element('p',spec.warning),element('p',spec.attackIds.map(id=>keyText(ref.notes.get(id))).join(' · ')),
    jsonDetails('Почему не подошли стандартные варианты',spec.attackIds.map(id=>diagnostic(ref,id).decision).slice(0,1)));
  for(const v of spec.options){
    const choice=draft.special[v.id];
    const label=v.state==='VERIFIED'?'Проверено моделью':v.state==='REJECTED'?'Отклонено моделью':'Требует практической проверки';
    const item=element('div');
    item.append(jsonDetails(v.code+' · '+label+(choice==='confirmed'?' · подтверждено экспертом':choice==='rejected'?' · отклонено экспертом':''),v));
    if(v.state!=='REJECTED')for(const [text,choice] of [['Подтвердить по исполнению','confirmed'],['Отклонить','rejected'],['Снять оценку',null]])
      item.append(buttons(text,()=>{
        const special={...draft.special};
        if(choice)special[v.id]=choice;else delete special[v.id];
        change({...draft,special});renderSpecial();
      }));
    box.append(item);
  }
  if(spec.rejected.length)box.append(jsonDetails('Исключённые варианты',spec.rejected));
}
async function openPack(pack,number,{trusted=false}={}){
  if(await editor.hash(pack.source)!==pack.sourceHash)throw Error('Хеш исходного MusicXML не совпадает.');
  const digest=await identity(pack);
  if(pack.identity&&pack.identity!==digest)throw Error('Хеш диагностического отчёта не совпадает.');
  pack.identity=digest;
  if(!trusted)pack.origin=pack.origin??null;
  const next=openReference(pack);
  const mapped=attachSource(next,editor);
  if(number!==loadNumber)return;
  ref=next;bridge=mapped;storageKey='play12.expert-review.v1:'+digest;undo=[];
  try{
    draft=validatedReview(ref,JSON.parse(localStorage.getItem(storageKey)??'null')??blank());
  }catch(error){
    draft=blank();status('Не удалось восстановить локальную разметку: '+error.message,true);
  }
  selected=ref.notes.keys().next().value;
  $('scope').value='attack';$('version').value='original';
  setNoteOptions();
  $('special').replaceChildren(...[...ref.special.values()].map(s=>option(s.structureId+' · '+s.attackIds.length+' атаки',s.structureId)));
  renderStats();
  status('Открываю игровое поле · '+pack.title);
  await mountField(number);
  if(number===loadNumber){
    disableSection(false);
    renderYellow();renderSpecial();renderState();
    status(pack.title+' · '+ref.notes.size+' атак · '+(pack.report.primary.hand==='R'?'правая рука':'левая рука'));
  }
}
async function openChoice(){
  const number=++loadNumber;
  const row=catalog.find(r=>r.id===$('composition').value);
  if(!row)return;
  observer?.disconnect();controller=null;ref=null;
  disableSection(true);
  $('field').removeAttribute('src');
  for(const id of ['statistics','diagnostics','special-panel','reviews','fragment-fingers'])$(id).replaceChildren();
  $('selected').textContent='';
  const hand=$('hand').value,path=row.hands[hand];
  if(!path){
    status('Для этой руки нет исходного расчёта и Hand Profile. Можно импортировать соответствующий отчёт.');
    return;
  }
  status('Загрузка · '+row.title);
  try{
    let pack=privateEntries.get(path);
    if(!pack){
      const response=await fetch('corpus/'+path);
      if(!response.ok)throw Error('Контрольный JSON недоступен.');
      pack=await response.json();
      if(pack.identity!==row.identity)throw Error('Исходный расчёт отличается от контрольного набора.');
    }else pack=structuredClone(pack);
    await openPack(pack,number,{trusted:!privateEntries.has(path)});
  }catch(error){if(number===loadNumber)status(error.message,true);}
}
$('composition').onchange=$('hand').onchange=openChoice;
$('version').onchange=refreshField;
$('attack').onchange=()=>jump(Number($('attack').value));
$('end').onchange=$('scope').onchange=()=>{renderSelection();drawMarks();};
$('undo').onclick=()=>{
  if(!undo.length)return;
  draft=undo.pop();saveDraft();renderState();renderSpecial();refreshField();
};
$('reset').onclick=()=>applyFinger(null,currentIds());
$('assessment').onsubmit=event=>{
  event.preventDefault();
  if(!ref)return;
  const entry={ids:currentIds(),physical:$('physical').value,pedagogy:$('pedagogy').value,
    comment:$('comment').value,checked:$('checked').checked};
  if(entry.ids.length){
    change({...draft,reviews:[...draft.reviews,entry]});
    $('comment').value='';$('checked').checked=false;
  }
};
$('group').onchange=renderYellow;
$('yellow-group').onchange=renderYellowAttacks;
$('yellow-attack').onchange=()=>jump(Number($('yellow-attack').value));
$('yellow-jump').onclick=()=>jump(Number($('yellow-attack').value));
for(const [button,offset] of [['yellow-prev',-1],['yellow-next',1]])$(button).onclick=()=>{
  const ids=yellow.flatMap(g=>g.ids);
  if(!ids.length)return;
  const index=ids.indexOf(selected);
  yellowIndex=index<0?(offset===1?0:ids.length-1):(index+offset+ids.length)%ids.length;
  const id=ids[yellowIndex];
  $('yellow-group').selectedIndex=yellow.findIndex(g=>g.ids.includes(id));
  renderYellowAttacks();$('yellow-attack').value=id;jump(id);
};
$('special').onchange=goSpecial;
$('large').onclick=()=>{
  const yes=$('field').parentElement.classList.toggle('expanded');
  $('large').setAttribute('aria-pressed',String(yes));
  $('large').textContent=yes?'Свернуть поле':'Развернуть поле';
};
$('export').onclick=()=>ref&&asFile('Play12-Fingering-Review.json',exportReview(ref,draft));
$('reference').onclick=()=>ref&&asFile('Play12-FE-Original.json',ref.bundle);
$('import').onchange=async()=>{
  try{
    const file=$('import').files[0];
    if(ref&&file)change(importReview(ref,JSON.parse(await file.text())));
    refreshField();renderSpecial();
  }catch(error){status(error.message,true);}
  finally{$('import').value='';}
};
$('register').onclick=async()=>{
  try{
    const primary=$('primary').files[0],file=$('source').files[0];
    if(!primary)throw Error('Выберите исходный JSON отчёт.');
    const input=JSON.parse(await primary.text());
    const source=input.source&&input.format==='play12-review-reference/1'?input.source:
      file?await Play12MXL.read(file):null;
    if(!source)throw Error('Выберите MusicXML или MXL.');
    const report=input.report??input;
    const trackId=input.trackId??report.noteStructures?.trackId;
    const title=input.title??file?.name??trackId;
    const sourceHash=await editor.hash(source);
    if(input.sourceHash&&input.sourceHash!==sourceHash)throw Error('Хеш источника не совпадает.');
    const bundle={format:'play12-review-reference/1',sourceHash,source,trackId,title,report,origin:input.origin??null};
    bundle.identity=await identity(bundle);
    const next=openReference(bundle);attachSource(next,editor);
    const id='import-'+bundle.identity;
    let memoryOnly=false;
    try{await keepReference(id,bundle);}catch{memoryOnly=true;}
    const catalogId=addPrivate(id,bundle);
    updateCatalog();
    $('composition').value=catalogId;$('hand').value=report.primary.hand;
    await openChoice();
    if(memoryOnly&&ref)status('Расчёт открыт. Хранилище исходников недоступно, поэтому сохраните копию исходного расчёта.',true);
  }catch(error){status(error.message,true);}
};
function addPrivate(id,bundle){
  privateEntries.set(id,bundle);
  const hand=bundle.report.primary.hand;
  const sameScore=catalog.find(row=>row.sourceHash===bundle.sourceHash&&!row.hands[hand]);
  if(sameScore){
    sameScore.hands[hand]=id;
    return sameScore.id;
  }
  if(!catalog.some(row=>row.id===id))
    catalog.push({id,title:bundle.title,sourceHash:bundle.sourceHash,hands:{[hand]:id}});
  return id;
}
async function init(){
  const response=await fetch('corpus/manifest.json');
  if(response.ok)catalog=await response.json();
  try{
    for(const entry of await importedReferences())addPrivate(entry.id,entry.bundle);
  }catch{}
  updateCatalog();
  if(catalog.length)await openChoice();
  else status('Контрольный набор отсутствует. Импортируйте исходный JSON и партитуру.');
}
disableSection(true);
init().catch(error=>status(error.message,true));
