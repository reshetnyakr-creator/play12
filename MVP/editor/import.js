(async()=>{'use strict';const t=window.Play12UI?.t||((s)=>s),uiError=window.Play12UI?.error||((s)=>s);const E=Play12Editor,$=id=>document.getElementById(id),journal={import:{status:'idle'},engine:{status:'idle'},saving:{status:'not_saved'}};let xml,doc,selection,handMap={},mode='engine',busy=false,config=await fetch('/MVP/editor/beginner.json?v=stage19').then(r=>r.json());const developer=new URLSearchParams(location.search).get('dev')==='1';$('dev').hidden=!developer;function message(s){$('status').textContent=s;$('diagnostics').textContent=JSON.stringify(journal,null,2);}function failure(e){journal.error=e.message;message(t('Не удалось завершить обработку: ')+uiError(e.message));}function choose(value){mode=value;}
const dialog=$('part-dialog');
const partList=$('part-list');
const copy=(ru,en)=>Play12UI.isEn()?en:ru;
const sourceDialog=document.createElement('dialog');
sourceDialog.className='import-fingering-dialog';
const sourceTitle=document.createElement('h2');
sourceTitle.id='import-fingering-title';
sourceTitle.tabIndex=-1;
sourceTitle.setAttribute('autofocus','');
sourceTitle.textContent=copy('Выбор аппликатуры','Choose fingering');
sourceDialog.setAttribute('aria-labelledby',sourceTitle.id);
sourceDialog.append(sourceTitle);
for(const line of [
  copy('В загруженном произведении уже указана аппликатура.','The imported piece already contains fingering information.'),
  copy('Какую аппликатуру использовать?','Which fingering would you like to use?')
]){
  const paragraph=document.createElement('p');
  paragraph.textContent=line;
  sourceDialog.append(paragraph);
}
for(const [value,title] of [['engine','Play12 Fingering Engine'],['source',copy('Аппликатура из файла','Fingering from file')]]){
  const button=document.createElement('button');
  button.type='button';
  button.id=value==='engine'?'engine-source':'file-source';
  button.className=value==='engine'?'button button-primary':'button';
  button.textContent=title;
  button.onclick=()=>{
    choose(value);
    sourceDialog.close();
    $('save').hidden=false;
  };
  sourceDialog.append(button);
}
sourceDialog.oncancel=()=>{reset();message('');};
document.body.append(sourceDialog);
function reset(){
  xml=doc=selection=null;
  $('file').value='';
  $('setup').hidden=$('save').hidden=true;
  $('warnings').textContent='';
  journal.import={status:'idle'};
  journal.engine={status:'idle'};
  journal.saving={status:'not_saved'};
  delete journal.error;delete journal.hands;
}
function ready(parts){
  selection=parts.map(p=>p.id);
  handMap={};
  const unresolved=[];
  for(const {id,node} of parts){
    const staffs=[...new Set(Array.from(node.querySelectorAll('note'),n=>n.querySelector('staff')?.textContent.trim()||'1'))];
    for(const staff of staffs){
      const clef=Array.from(node.querySelectorAll('clef')).find(c=>(c.getAttribute('number')||'1')===staff);
      const sign=clef?.querySelector('sign')?.textContent.trim();
      const key=id+':'+staff;
      if(staffs.includes('1')&&staffs.includes('2'))handMap[key]=staff==='1'?'R':staff==='2'?'L':null;
      else if(sign==='G'||sign==='F')handMap[key]=sign==='G'?'R':'L';
      else unresolved.push(key);
    }
  }
  journal.hands={map:handMap,unresolved,basis:'two-staff convention or explicit G/F clef'};
  const hasFingering=parts.some(part=>part.node.querySelector('fingering'));
  $('setup').hidden=false;
  $('save').hidden=hasFingering;
  if(hasFingering)sourceDialog.showModal();
  message('');
}
function loadScore(source,name,previousSelection){
  const parsed=E.parseMusicXML(source);
  const {parts,automatic}=Play12ImportParts.inspect(parsed);
  xml=source;
  $('title').textContent=parsed.querySelector('work-title')?.textContent.trim()||parsed.querySelector('movement-title')?.textContent.trim()||name;
  const ids=previousSelection||automatic;
  const selected=ids&&parts.filter(p=>ids.includes(p.id));
  journal.import={status:'parsed',file:name,parts:parts.map(({node,...part})=>part)};
  if(selected?.length){ready(selected);return;}

  const combine=$('combine-parts');
  const confirm=$('confirm-parts');
  const radios=[];
  partList.replaceChildren();
  for(const part of parts){
    const label=document.createElement('label');
    const input=document.createElement('input');
    input.type='radio';
    input.name='import-part';
    input.disabled=!part.notes;
    const name=part.name||part.id;
    const instrument=part.instrument||copy('Инструмент не определён','Unknown instrument');
    const notes=new Intl.NumberFormat(document.documentElement.lang).format(part.notes);
    label.append(input,document.createTextNode(` ${name} [${part.id}] · ${instrument} · ${notes} ${copy('нот','notes')}`));
    partList.append(label);
    radios.push({input,part});
  }
  combine.checked=false;
  combine.disabled=parts.filter(p=>p.notes).length<2;
  const picked=()=>radios.filter(({input})=>input.checked).map(({part})=>part);
  function update(){
    confirm.disabled=picked().length<(combine.checked?2:1);
    $('combine-warning').hidden=!combine.checked;
  }
  partList.onchange=update;
  combine.onchange=()=>{
    const checked=radios.find(({input})=>input.checked);
    for(const {input} of radios){
      input.type=combine.checked?'checkbox':'radio';
      if(!combine.checked)input.checked=input===checked?.input;
    }
    update();
  };
  confirm.onclick=()=>{dialog.close();ready(picked());};
  const cancel=()=>{dialog.close();reset();message('');$('file').parentElement.focus();};
  $('cancel-parts').onclick=cancel;
  dialog.oncancel=event=>{event.preventDefault();cancel();};
  update();
  message('');
  dialog.showModal();
}
async function importFile(file) {
  if(!file||busy)return;
  busy=true;
  reset();
  choose('engine');
  message(t('Чтение файла…'));
  try{
    if(!/\.(xml|musicxml|mxl)$/i.test(file.name))throw Error(t('Выберите MusicXML или MXL'));
    loadScore(await Play12MXL.read(file),file.name);
  }catch(e){failure(e);}finally{busy=false;}
}
$('file').onchange=ev=>importFile(ev.target.files[0]);
function explainEmpty(run){
  if(mode==='source')return copy('В выбранных партиях нет поддерживаемых обозначений пальцев.','The selected parts contain no supported fingering marks.');
  if(run.search_status==='budget_exhausted')return copy('Расчёт достиг лимита времени.','The search reached its time limit.');
  const reasons=Object.values(run.unassignedReasons||{});
  if(reasons.includes('MODEL_CONFLICT_UNRESOLVED_KEY'))return copy(
    'Совпадающие физические контакты не удалось однозначно распределить между пальцами.',
    'Overlapping physical contacts could not be assigned to fingers unambiguously.');
  if(reasons.length&&reasons.every(reason=>reason==='EXCLUDED'))return copy(
    'Структура нот или исполнительские обозначения не поддерживаются автоматическим назначением.',
    'The note structure or performance markings are unsupported by automatic fingering.');
  return copy('В рамках действующих правил движок не нашёл допустимой аппликатуры.','The engine found no fingering within the current rules.');
}
function calculate(score){
  return new Promise((resolve,reject)=>{
    const worker=new Worker('/MVP/editor/worker.js?v=fingering-v12-test2');
    const finish=(error,result)=>{
      clearTimeout(timer);
      worker.terminate();
      if(error)reject(error);
      else resolve(result);
    };
    const workerError=detail=>Error(copy('Внутренняя ошибка Fingering Engine. ','Internal Fingering Engine error. ')+detail);
    const timer=setTimeout(()=>finish(Error(t('Превышено время расчёта'))),25000);
    worker.onmessage=({data})=>data.error?finish(workerError(data.error)):finish(null,data.run);
    worker.onerror=e=>finish(workerError(e.message));
    worker.postMessage({score,config,locks:{},detailed:developer});
  });
}
async function prepare(){
  if(journal.hands.unresolved.length)throw Error(copy('Не удалось определить руку для нотоносцев: ','Could not determine the hand for staves: ')+journal.hands.unresolved.join(', '));
  if(Object.values(handMap).some(v=>!v))throw Error(t('Укажите руку каждого нотоносца'));
  message(t('Расчёт аппликатуры…'));
  const score=E.importXML(xml,handMap,selection);
  const run=await calculate(score);
  journal.source=mode;
  const sourceHash=await E.hash(xml);
  score.editor.metricMap.sourceHash=sourceHash;
  doc={schema:'play12-editor-document/1',id:crypto.randomUUID(),title:$('title').textContent,source:xml,partIds:selection,sourceHash,score,run,runs:[run],mode,manual:{},history:[],cursor:0,revision:1};
  journal.engine=run;
  const notes=E.events(E.effective(doc)),assigned=notes.filter(e=>e.method.finger!=null).length;
  const count=assigned+t(' из ')+notes.length+t(' нот.');
  $('warnings').textContent=assigned<notes.length?t('Аппликатура неполная: ')+count:'';
  message(t('Произведение подготовлено. Назначено ')+count);
  if(!assigned&&notes.length){
    $('warnings').textContent+=' '+explainEmpty(run);
    message(copy('Нажмите «Сохранить в мои мелодии» ещё раз, чтобы сохранить без аппликатуры.',
      'Select “Save to My Melodies” again to save without fingering.'));
    return false;
  }
  return true;
}
$('save').onclick=async()=>{if(busy||sourceDialog.open)return;busy=true;try{$('save').disabled=true;if(!doc&&!await prepare()){$('save').disabled=false;return;}message(t('Сохранение…'));doc.userId=Play12MainData.profile().userId;const existing=await Play12MainData.findImport(doc.sourceHash,doc.mode,selection,selection.length===journal.import.parts.length);if(existing&&!E.sameScoreTiming(existing.score,doc.score,true)){
  if(confirm(copy('Распознанное музыкальное время изменилось. Сохранить новую версию отдельной мелодией? Существующая версия и ручная аппликатура сохранятся.',
    'The imported musical timing has changed. Save the new version as a separate melody? The existing melody and manual fingering will be kept.'))){
    doc.parentId=existing.id;
    await E.Store.put(doc);
  }else doc=existing;
}else if(existing){
  const revision=existing.revision;
  // E01 v1.2.1 marks a merged cross-hand contact separately from same-hand groups.
  // Keep the existing score, coverage and user-edit safeguards for this upgrade.
  const improvedModel=Boolean(doc.score.editor.fermataTimeline||doc.run.releaseShift?.length||
    doc.run.contacts?.some(c=>c.sharedAcrossHands||c.unisonGroups?.length||c.arpeggio))&&existing.run.version!==doc.run.version&&
    Object.entries(existing.run.assignments).every(([id,finger])=>finger==null||doc.run.assignments[id]!=null);
  if(existing.mode==='engine'&&(existing.run.search_status==='budget_exhausted'||improvedModel)&&
     !doc.run.validation.conflicts.length&&!existing.history?.length&&
     doc.run.assigned>existing.run.assigned&&!Object.keys(existing.manual||{}).length&&
     !localStorage.getItem('play12.main.draft:'+existing.id)){
    await E.Store.put({...existing,score:doc.score,run:doc.run,runs:[...(existing.runs||[existing.run]),doc.run],revision:revision+1},revision);
  }
  doc=await E.Store.get(existing.id);
}else await E.Store.put(doc);const saved=await E.Store.get(doc.id);if(!saved||saved.sourceHash!==doc.sourceHash)throw Error(t('Не удалось подтвердить запись в библиотеке'));journal.saving={status:'saved',id:doc.id};location.href=Play12Routes.path('main')+'?composition='+encodeURIComponent(doc.id);}catch(e){journal.saving={status:'error',message:e.message};failure(e);$('save').disabled=false;}finally{busy=false;}};
const importLanguageState='play12.import.locale-draft';Play12Routes.languages(document.querySelector('.language-switch'),'import');
for(const link of document.querySelectorAll('[data-play12-language]'))link.addEventListener('click',ev=>{if(busy){ev.preventDefault();message(Play12UI.isEn()?'Wait until processing finishes before changing language.':'Дождитесь окончания обработки перед сменой языка.');return;}if(xml){try{sessionStorage.setItem(importLanguageState,JSON.stringify({xml,selection,mode,file:journal.import.file}));}catch(e){ev.preventDefault();failure(Error(Play12UI.isEn()?'The selected file could not be retained. Save it before changing language.':'Не удалось сохранить выбранный файл для смены языка. Сначала сохраните произведение.'));}}});
try{const saved=JSON.parse(sessionStorage.getItem(importLanguageState));sessionStorage.removeItem(importLanguageState);if(saved?.xml){loadScore(saved.xml,saved.file||'MusicXML',saved.selection);choose(saved.mode||'engine');}}catch(e){failure(e);}
const upload=$('import-file-button');
function importFiles(files) {
  if(busy || document.querySelector('dialog[open]')) return;
  if(files.length===1) importFile(files[0]);
  else if(files.length>1) failure(Error(copy('Загрузите один файл за раз.','Upload one file at a time.')));
}
upload.addEventListener('keydown',event=>{
  if(event.key!=='Enter'&&event.key!==' ')return;
  event.preventDefault();
  $('file').click();
});
function fileDrag(event) {return Array.from(event.dataTransfer?.types||[]).includes('Files');}
for(const type of ['dragenter','dragover']) upload.addEventListener(type,event=>{
  if(!fileDrag(event))return;
  event.preventDefault();
  event.dataTransfer.dropEffect='copy';
  upload.classList.add('is-drop-target');
});
upload.addEventListener('dragleave',()=>upload.classList.remove('is-drop-target'));
upload.addEventListener('drop',event=>{
  if(!fileDrag(event))return;
  event.preventDefault();
  upload.classList.remove('is-drop-target');
  importFiles(Array.from(event.dataTransfer.files));
});
document.addEventListener('paste',event=>{
  if(event.defaultPrevented||busy||document.querySelector('dialog[open]')||
    event.target.closest?.('input, textarea, select, [role="textbox"]')||event.target.isContentEditable)return;
  const clipboard=event.clipboardData;
  if(!clipboard)return;
  const files=Array.from(clipboard.files);
  if(files.length){event.preventDefault();importFiles(files);return;}
  const text=clipboard.getData('text/plain');
  if(!/<score-(?:partwise|timewise)(?=[\s>])/.test(text))return;
  event.preventDefault();
  if(new TextEncoder().encode(text).length>8*1024*1024){
    failure(Error(copy('Текст MusicXML превышает 8 МиБ.','MusicXML text exceeds 8 MiB.')));
    return;
  }
  importFile(new File([text],'clipboard.musicxml',{type:'application/xml'}));
});

function setupImportHelp() {
  const title=copy('Где взять ноты?','Where to find sheet music?');
  const help=$('import-help');
  help.setAttribute('aria-label',title);
  const make=(tag,text)=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    return node;
  };
  const dialog=make('dialog'),heading=make('h2',title),sections=make('dl');
  dialog.className='import-help-dialog';
  heading.tabIndex=-1;
  heading.setAttribute('autofocus','');
  heading.id='import-help-title';
  dialog.setAttribute('aria-labelledby',heading.id);
  for(const [question,answer] of [
    [copy('Что такое MusicXML?','What is MusicXML?'),copy('MusicXML — цифровой формат музыкальных нот. Play12 преобразует такие файлы в свою графическую систему и подбирает аппликатуру.','MusicXML is a digital sheet music format. Play12 converts these files into its own notation system and assigns fingering.')],
    [copy('Где найти произведение?','Where can I find a piece?'),copy('Введите название любимой композиции в поисковике, добавив MusicXML или MXL.','Search for the name of your favourite piece, adding MusicXML or MXL to your search.')],
    [copy('Как выбрать ноты?','How do I choose sheet music?'),copy('Выбирайте фортепианные аранжировки подходящей сложности. Перед загрузкой прослушайте произведение, если сайт предоставляет такую возможность.','Choose piano arrangements that match your skill level. Listen to the piece before downloading it if the website offers a preview.')],
    [copy('Как загрузить произведение?','How do I upload a piece?'),copy('Скачайте файл в формате .musicxml, .xml или .mxl и загрузите его в Play12.','Download a .musicxml, .xml or .mxl file and upload it to Play12.')]
  ])sections.append(make('dt',question),make('dd',answer));
  const confirm=make('button',copy('Понятно','Got it'));
  confirm.type='button';
  confirm.className='button button-primary';
  confirm.onclick=()=>dialog.close();
  dialog.append(heading,sections,confirm);
  document.body.append(dialog);
  const key='play12.import.help-seen.v1';
  const open=()=>{if(!document.querySelector('dialog[open]'))dialog.showModal();};
  help.onclick=open;
  dialog.addEventListener('close',()=>{try{localStorage.setItem(key,'1');}catch(_){}});
  try{if(!localStorage.getItem(key))open();}catch(_){open();}
}

$('export').onclick=()=>{const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(journal,null,2)],{type:'application/json'}));a.href=url;a.download='play12-import-log.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};$('file').disabled=false;setupImportHelp();message('');})().catch(e=>{const u=window.Play12UI;document.getElementById('status').textContent=(u?.t||((s)=>s))('Ошибка загрузки: ')+(u?.error||((s)=>s))(e.message);});
