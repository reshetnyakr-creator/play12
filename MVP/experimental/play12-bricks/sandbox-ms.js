const MS = globalThis.Play12BrickStructures;
let msReport = null, msIndex = 0n, msSelected = null;
const msVisible = () => el('msVisible').checked;
const msRoute = () => msReport?.routes[activeRoute];
const msChoice = () => msRoute() ? MS.partitionAt(msRoute(), msIndex).map(id => msRoute().candidates[id]) : [];
const msPosition = i => msRoute().bricks.findIndex(brick => brick.start <= i && i <= brick.end);
const description = {
  MS01:'Повтор одной клавиши без паузы', MS02:'Подъём на 1–2 полутона',
  MS03:'Спуск на 1–2 полутона', MS04:'Поступенное движение с одним разворотом',
  MS05:'Не менее трёх одновременно атакуемых клавиш', MS06:'Точное соответствие набору клавиш аккорда',
  MS07:'Подтверждённое продолжение арпеджио в следующем кирпичике', MS08:'Чередование двух клавиш',
  MS09:'Свободная последовательность оставшихся нот', MS10:'Две одновременные атаки без октавы',
  MS11:'Две одновременные атаки через 12 полутонов', MS12:'Одна оставшаяся атака'
};

function analyzeMS() {
  msIndex = 0n;
  msSelected = null;
  msReport = MS.recognizeBrickStructures({hand:'R', trackId:track.id, profile:profile.name,
    groups:data.groups, routes:data.routes, patterns:data.reps}, MS.library);
}
function msInspect(structure) {
  msSelected = structure.id;
  const box = el('msDetails');
  box.replaceChildren(make('strong', structure.type + ' · ' + description[structure.type]),
    make('p', structure.brickIds.join(' → ') + ' · атаки ' + structure.startAttack + '–' + structure.endAttack),
    make('p', 'Расстояния: ' + (structure.distances.join(', ') || '—') + ' · ' + structure.attackIds.length + ' атак'));
  const refs = [...new Set(structure.library?.map(reference => reference.provenance.rowId) ?? [])];
  if (refs.length) box.append(make('p', 'Строки библиотеки: ' + refs.join(', ')));
  if (structure.patternIds.length) box.append(make('p', 'Рисунки этапа 1: ' + structure.patternIds.map(id => 'R'+id).join(', ')));
  for (const id of structure.nested ?? []) {
    const nested = msRoute().candidates[id];
    const link = make('button', 'MS01 · ' + name(nested.pitches[0]) + ' · ' + nested.attackIds.length + ' атак');
    link.onclick = () => msInspect(nested);
    box.append(link);
  }
}
function renderMSPanel() {
  if (!msRoute()) return;
  el('msIndex').value = String(msIndex+1n);
  el('msTotal').textContent = 'из ' + msRoute().partitionCount;
  el('msPrev').disabled = msIndex === 0n;
  el('msNext').disabled = msIndex+1n === BigInt(msRoute().partitionCount);
  const choices = msChoice().filter(c => msPosition(c.startGroup) <= activeBrick && msPosition(c.endGroup) >= activeBrick);
  const list = el('msList');
  list.replaceChildren();
  for (const c of choices) {
    const button = make('button', c.type + ' · ' + (c.startGroup+1) + '–' + (c.endGroup+1));
    button.onclick = () => msInspect(c);
    list.append(button);
  }
  const selected = choices.find(c => c.id === msSelected) ?? choices[0];
  if (selected) msInspect(selected);
  else el('msDetails').textContent = 'В этом кирпичике нет структур.';
}
function renderMSLane(axis, scroll, layout, scale) {
  if (!msVisible() || !msRoute()) return;
  const rowHeight = 22, ends = [];
  const lane = sv('svg',{width:layout.width,role:'group','aria-label':'Нотные структуры',class:'msLane'});
  for (const structure of msChoice()) {
    const x = data.groups[structure.startGroup].t * scale;
    const endGroup = data.groups[structure.endGroup];
    const end = Math.max(...endGroup.att.filter(n => structure.attackIds.includes(n.id)).map(n => n.e),
      endGroup.t + 1/8) * scale;
    const width = Math.max(2,end-x);
    let row = ends.findIndex(value => value <= x);
    if (row < 0) row = ends.length;
    ends[row] = x+width;
    const y = row * rowHeight;
    const interactive = sv('g',{'aria-label':structure.type+' · '+description[structure.type],
      tabindex:0,role:'button','data-ms':structure.type});
    interactive.classList.add('msStructure');
    interactive.append(sv('rect',{x,y:y+2,width,height:19,rx:3,
      fill:'#f6f1ff',stroke:'#6e52a8','stroke-dasharray':structure.type==='MS07'?'5 2':'none'}));
    if (width >= 23) interactive.append(sv('text',{x:x+3,y:y+15,fill:'#402773','font-size':10},
      structure.type+(structure.nested?.length ? ' · MS01' : '')));
    for (const id of structure.nested ?? []) {
      const nested = msRoute().candidates[id];
      const from = data.groups[nested.startGroup].t * scale;
      const to = Math.max(...data.groups[nested.endGroup].att.filter(n => nested.attackIds.includes(n.id)).map(n => n.e)) * scale;
      const line = sv('line',{x1:from,x2:Math.min(end,to),y1:y+19,y2:y+19,stroke:'#974cab','stroke-width':3,
        'data-nested':'MS01'});
      line.append(sv('title',{},'MS01 · '+nested.attackIds.length+' атак'));
      interactive.append(line);
    }
    if (structure.type === 'MS07') for (const part of msRoute().bricks.filter(b => b.start>structure.startGroup && b.start<=structure.endGroup)) {
      const split = data.groups[part.start].t * scale;
      interactive.append(sv('line',{x1:split,x2:split,y1:y+2,y2:y+21,stroke:'#402773','stroke-width':2}));
    }
    interactive.append(sv('title',{},structure.type+' · '+description[structure.type]));
    const inspect = () => { activeBrick = msPosition(structure.startGroup); msSelected = structure.id; renderRoute(); };
    interactive.addEventListener('click',inspect);
    interactive.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect();}});
    lane.append(interactive);
  }
  const height = Math.max(rowHeight, ends.length * rowHeight);
  lane.setAttribute('height', height);
  const label = sv('svg',{width:64,height,class:'msLane'});
  label.append(sv('text',{x:5,y:15,fill:'#402773','font-size':11},'СТРУКТУРЫ'));
  axis.prepend(label);
  scroll.prepend(lane);
}
function selectMS(value) {
  try {
    const index = BigInt(value) - 1n;
    if (!msRoute() || index < 0n || index >= BigInt(msRoute().partitionCount)) throw Error();
    msIndex = index;
    msSelected = null;
    renderRoute();
  } catch {
    el('msIndex').value = String(msIndex+1n);
    el('msIndex').setCustomValidity('Введите номер существующего разбиения');
    el('msIndex').reportValidity();
    el('msIndex').setCustomValidity('');
  }
}
el('msIndex').onchange = e => selectMS(e.target.value);
el('msPrev').onclick = () => selectMS(msIndex);
el('msNext').onclick = () => selectMS(msIndex+2n);
el('msVisible').onchange = () => {if(data)renderScore(data.routes[activeRoute]);};
