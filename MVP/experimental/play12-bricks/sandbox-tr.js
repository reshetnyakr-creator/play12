const TR = globalThis.Play12BrickTransitions;
let trReport = null, trRenderedRoute = null, trSelected = null;
const trRoute = () => trReport?.routes[activeRoute];
const trReason = {
  POSITION_NOT_DETERMINED:'Для одного из кирпичиков нет опорного центра',
  NO_PHYSICAL_POSITION_CHANGE:'Центры совпадают',
  NO_KEY_MOVEMENT:'Та же клавиша',
  DIRECTION_INCOMPATIBLE:'Направление не соответствует механизму для этой руки',
  DISTANCE_ABOVE_FOUR_SEMITONES:'Расстояние больше 4 полутонов',
  NO_MATCHING_KEY_COMBINATION:'Ни одна пара клавиш не подходит по направлению и расстоянию',
  HELD_KEY_OUTSIDE_ONE_POSITION_FRAME:'Удерживаемая клавиша вне одной из двух рамок',
  DIRECTION_AND_DISTANCE_MATCH:'Направление и расстояние подходят',
  CONTINUOUS_HOLDS_REQUIRE_CHECK:'Сохранение удержаний нужно проверить при выборе аппликатуры',
  HELD_KEY_REACH_UNCONFIRMED:'Доступность части удержаний не установлена',
  NO_CONTINUOUS_HOLDS:'Нет удержаний через границу',
  HELD_KEY_REACHABLE_IN_BOTH_FRAMES:'Модель допускает клавишу в обеих рамках',
  DISTANCE_NOT_A_FILTER:'Расстояние само по себе не исключает перенос',
  NO_CONTINUOUS_HELD_CONTACT:'Нет контакта, непрерывного через границу',
  HELD_KEY_REACH_NOT_ESTABLISHED_IN_BOTH_FRAMES:'Доступность удерживаемой клавиши в обеих рамках не установлена'
};
const trStatusLabels = {POTENTIAL:'Кандидат',EXCLUDED:'Исключён',UNDETERMINED:'Не определён'};
const trReasons = codes => codes.map(code => trReason[code] ?? code).join('. ');
const trPairText = pair => name(pair.from.key)+' → '+name(pair.to.key)+' · '+pair.distance+' пт';
const trDistance = boundary => [...new Set(boundary.combinations.map(pair => pair.distance))].sort((a,b)=>a-b).join('/');
const trCodes = (boundary, space) => {
  const codes = boundary.potential.join(' / ');
  return (space >= codes.length*6+5 ? codes : boundary.potential.map(code=>code.slice(2)).join('/')) || '!';
};
function analyzeTR() {
  const frame = {outer:[...profile.yellow],reachableOffsets:map(profile)
    .filter(entry => entry.g.length || entry.y.length).map(entry => entry.n)};
  const {hand,groups,routes} = msReport;
  trReport = TR.analyzeBrickTransitions({hand,groups,routes,frame});
  trRenderedRoute = null;
  trSelected = null;
}
function inspectTR(boundary, moveToPanel = false) {
  trSelected = boundary.id;
  const box = el('trDetails');
  box.replaceChildren(make('strong',boundary.fromBrickId+' → '+boundary.toBrickId+' · '+
    (boundary.fromPosition.id ?? '—')+' → '+(boundary.toPosition.id ?? '—')+' · доля '+boundary.boundaryTime));
  if (boundary.problematic) box.append(make('p','Проблемная граница. Допуск не установлен в этой модели.','warning'));
  const holds = boundary.holds.map(hold=>name(hold.key)+' · ID '+hold.attackId+' до '+hold.end);
  box.append(make('p','Удержания через границу: '+(holds.join(', ') || 'нет')));
  box.append(make('p','Пары атак: '+boundary.combinations.map(trPairText).join('; ')));
  const list = make('dl');
  for (const [code,result] of Object.entries(boundary.mechanisms)) {
    list.append(make('dt',code+' · '+trStatusLabels[result.status]),make('dd',trReasons(result.reasons)));
    if (result.combinations) for (const item of result.combinations)
      list.append(make('dd',trPairText(boundary.combinations[item.combination])+' · '+
        (item.matchesDirectionAndDistance ? 'Направление и расстояние подходят' : trReasons(item.reasons))));
    if (result.holds) for (const item of result.holds)
      list.append(make('dd',name(item.key)+' · '+trReasons(item.reasons)));
  }
  box.append(list);
  for (const button of el('trBoundaries').querySelectorAll('button')) button.setAttribute('aria-pressed',String(button.dataset.boundary===trSelected));
  if (moveToPanel) box.scrollIntoView({block:'nearest'});
}
function renderTRPanel() {
  const route = trRoute();
  if (!route || route === trRenderedRoute) return;
  trRenderedRoute = route;
  const {summary} = route;
  el('trSummary').textContent = [
    'Границ '+summary.boundaries,
    ...Object.entries(summary.potentialByCode).map(([code,count])=>code+' '+count),
    'Один механизм '+summary.uniqueMechanism,'Несколько '+summary.multipleMechanisms,
    'Проблемных '+summary.problematic,'С удержаниями '+summary.withHolds,
    route.elapsedMs.toFixed(1)+' мс'
  ].join(' · ');
  el('trDistances').textContent = 'Расстояния по парам клавиш: '+
    (Object.entries(summary.distanceDistribution).map(([distance,count])=>distance+' пт × '+count).join(', ') || '—');
  const list = el('trBoundaries');
  list.replaceChildren();
  el('trDetails').textContent = route.boundaries.length ? '' : 'На этом маршруте нет соседних кирпичиков.';
  for (const boundary of route.boundaries) {
    const label = boundary.fromBrickId+' → '+boundary.toBrickId+' · '+
      (boundary.potential.join(', ') || 'Проблема')+' · '+trDistance(boundary)+' пт'+
      (boundary.holds.length ? ' · удерж. '+boundary.holds.length : '');
    const button = make('button',label,boundary.problematic ? 'trProblem' : undefined);
    button.dataset.boundary = boundary.id;
    button.onclick = () => inspectTR(boundary);
    list.append(button);
  }
  if (route.boundaries.length) inspectTR(route.boundaries[0]);
}
function renderTRLane(axis, scroll, layout, scale) {
  const route = trRoute();
  if (!el('trVisible').checked || !route?.boundaries.length) return;
  const lane = sv('svg',{class:'trLane',width:layout.width,height:36,role:'group','aria-label':'Переходы TR01–TR04'});
  for (const [i,boundary] of route.boundaries.entries()) {
    const x = boundary.boundaryTime*scale;
    const space = (route.boundaries[i+1]?.boundaryTime ?? layout.end)*scale-x;
    const tag = sv('g',{class:'trMarker',role:'button',tabindex:0,'data-boundary':boundary.id,
      'aria-label':boundary.id+' · '+(boundary.potential.join(', ') || 'Проблемная граница')});
    const ink = boundary.problematic ? '#a32122' : '#1c5663';
    tag.append(sv('path',{d:'M '+(x-4)+' 6 L '+(x+4)+' 6 L '+x+' 14 Z',fill:ink}),
      sv('line',{x1:x,x2:x,y1:11,y2:36,stroke:ink}));
    if (space > 31) tag.append(sv('text',{x:x+4,y:18,fill:ink,'font-size':10},trCodes(boundary,space)),
      sv('text',{x:x+4,y:30,fill:ink,'font-size':10},
        trDistance(boundary)+' пт'+(boundary.holds.length ? ' · У'+boundary.holds.length : '')));
    tag.append(sv('title',{},tag.getAttribute('aria-label')+' · '+trDistance(boundary)+' пт · удерж. '+boundary.holds.length));
    const choose = () => inspectTR(boundary,true);
    tag.addEventListener('click',choose);
    tag.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();choose();}});
    lane.append(tag);
  }
  const label = sv('svg',{width:64,height:36,class:'trLane'});
  label.append(sv('text',{x:5,y:18,fill:'#1c5663','font-size':10},'ПЕРЕХОДЫ'));
  axis.prepend(label);
  scroll.prepend(lane);
}
el('trVisible').onchange = () => { if (data) renderScore(data.routes[activeRoute]); };
