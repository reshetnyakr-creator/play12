import {keys} from '../../fingering-v21/profile.mjs';

const workerPath = '/MVP/experimental/fingering-v3/personal-pm-worker.mjs';
const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const pitch = key => key == null ? '—' : names[key % 12] + (Math.floor(key / 12) - 1);
const zones = {green: 'Комфорт по модели или профилю', yellow: 'Допустимая адаптация по модели',
  red: 'Подтверждённое ограничение профиля', gray: 'Недостаточно данных'};
const comparisons = {
  NO_KEY_DOMAIN_PROPOSAL: 'У прежнего центра нет предложения для требуемых клавиш.',
  NO_JOINT_CONTACT_WITNESS: 'У прежнего центра не найдено совместимое размещение контактов.',
  NO_COMPATIBLE_HELD_CONTINUATION: 'Прежний центр не продолжает допустимое состояние удержаний.',
  BETTER_SELECTED_PREFIX: 'Выбранный маршрут лучше уже по оценке пройденного участка.',
  COMPLETE_ROUTE_CONTEXT: 'Решение принято по всему маршруту, включая последующие атаки.'
};
const reasons = {
  NO_COMPATIBLE_CONTACT_WITNESS: 'Совместимое состояние удержаний не найдено',
  NO_SELECTED_FRAME_WITNESS: 'Есть вариант контактов без подтверждённой привязки к рамке',
  ADAPT_IN_FIXED_FRAME: 'Адаптация при прежнем центре',
  KEEP_FIXED_CENTER: 'Сохранение центра',
  RETURN_TO_SAME_CENTER: 'Возврат к ранее использованному центру',
  CHANGE_CENTER_FOR_ROUTE: 'Смена центра по результату сравнения полного маршрута',
  ENTER_FRAME: 'Вход в позицию'
};
const color = center => center == null ? '#ebedf1' :
  `hsl(${((center - keys[0]) * 137.508) % 360} 65% 83%)`;
function element(tag, label, parent) {
  const node = document.createElement(tag);
  if (label != null) node.textContent = label;
  parent?.append(node);
  return node;
}
function style() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/MVP/experimental/fingering-v3/trial/personal-pm-panel.css';
  document.head.append(link);
}
const button = (label, parent, click) => {
  const node = element('button', label, parent);
  node.type = 'button';
  node.onclick = click;
  return node;
};

export function attachPersonalPM(parent, getDocument, saveReport) {
  style();
  const panel = element('details', null, parent);
  panel.className = 'personal-pm main-tools';
  element('summary', 'Персональная рамка кисти · Position Map', panel);
  const controls = element('div', null, panel);
  controls.className = 'pm-controls';
  const hand = element('select', null, controls);
  hand.setAttribute('aria-label', 'Рука');
  for (const [value, label] of [['R','Правая рука'],['L','Левая рука']]) element('option', label, hand).value = value;
  const profile = element('select', null, controls);
  profile.setAttribute('aria-label', 'Hand Profile');
  for (const [value, label] of [['reference','Справочная модель Парнкатта'],['author','Контрольный профиль автора'],
    ['import','Индивидуальный профиль JSON']]) element('option', label, profile).value = value;
  const file = element('input', null, controls);
  file.type = 'file';
  file.accept = 'application/json,.json';
  file.setAttribute('aria-label', 'Загрузить Hand Profile JSON');
  file.hidden = true;
  profile.onchange = () => { file.hidden = profile.value !== 'import'; };
  const status = element('output', null, panel);
  const body = element('div', null, panel);
  let currentDocument, report, worker;
  const recalculate = button('Рассчитать позиции', controls, async () => {
    try {
      const doc = getDocument();
      if (!doc) return;
      const selected = profile.value;
      const custom = selected === 'import' ? JSON.parse(await file.files[0]?.text() ?? 'null') : undefined;
      if (selected === 'import' && !custom) throw Error('Выберите файл Hand Profile.');
      if (doc !== getDocument()) return;
      worker?.terminate();
      const job = new Worker(workerPath, {type: 'module'});
      worker = job;
      status.textContent = 'Расчёт позиционной карты…';
      job.onmessage = ({data}) => {
        job.terminate();
        if (worker !== job || doc !== getDocument()) return;
        worker = null;
        if (data.error) { status.textContent = data.error; return; }
        report = data.run.positionMap;
        status.textContent = '';
        render();
      };
      job.onerror = error => {
        job.terminate();
        if (worker === job) { worker = null; status.textContent = error.message; }
      };
      job.postMessage({score: doc.score, locks: doc.manual, options: {authorControl: selected === 'author', handProfile: custom}});
    } catch (error) { status.textContent = error.message; }
  });
  const exportButton = button('Скачать карту и диагностику JSON', controls, () => {
    if (report) saveReport('play12-personal-position-map.json', {...report, sourceHash: currentDocument.sourceHash});
  });
  hand.onchange = render;
  panel.addEventListener('toggle', () => { if (panel.open) render(); });

  function render() {
    body.replaceChildren();
    exportButton.disabled = !report;
    if (!report || !panel.open) return;
    const side = report.hands[hand.value];
    const located = side.layers.filter(row => row.positionId).reduce((n, row) => n + row.attackIds.length - row.blockedIds.length, 0);
    element('p', `${report.profile.id} · атаки в рамках ${located}/${side.contacts.length} · позиций ${Object.keys(side.frames).length}. Расчёт относится к исходной тональности.`, body);
    if (!side.segments.length) { element('p', 'Для этой руки нет канонических атак.', body); return; }
    const timeline = element('div', null, body);
    timeline.className = 'pm-timeline';
    const inspection = element('div', null, body);
    const picks = side.segments.map((segment, i) => {
      const item = button(`${segment.positionId ?? 'Без позиции'} · ${pitch(segment.center)} · ${segment.startLayer + 1}–${segment.endLayer + 1}`, timeline, () => inspect(i));
      item.style.background = color(segment.center);
      item.style.flexGrow = segment.attackIds.length;
      item.title = reasons[segment.reason];
      return item;
    });
    function inspect(index) {
      picks.forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)));
      inspection.replaceChildren();
      const segment = side.segments[index];
      const frame = side.frames[segment.positionId];
      const segmentLayers = side.layers.slice(segment.startLayer, segment.endLayer + 1);
      const entry = segmentLayers[0];
      element('p', reasons[entry.reason] + (entry.transfer ?
        '. Подтверждены только условия на концах модели, траектория переноса неизвестна.' : '.') +
        (entry.heldIds.length ? ' Удержания: ' + entry.heldIds.join(', ') : ''), inspection);
      if (comparisons[entry.comparison?.reason]) element('p', comparisons[entry.comparison.reason], inspection);
      const adaptations = segmentLayers.filter(layer => layer.status === 'ADAPTATION_MODEL').length;
      const open = segmentLayers.filter(layer => layer.status === 'UNKNOWN' || layer.status === 'UNLOCALIZED').length;
      element('p', `Опорный центр ${pitch(segment.center)} · адаптаций ${adaptations} · открытых слоёв ${open} · атак ${segment.attackIds.length}`, inspection);
      const legend = element('div', null, inspection);
      legend.className = 'pm-legend';
      for (const [zone, label] of Object.entries(zones)) element('span', label, legend).className = 'pm-' + zone;
      const viewport = element('div', null, inspection);
      viewport.className = 'pm-grid-scroll';
      const table = element('table', null, viewport);
      table.setAttribute('aria-label', 'Доступность клавиш и тепловая карта');
      const visible = keys.filter(key => Object.hasOwn(segment.heat, key) || key === segment.center ||
        frame && Object.values(frame.rows).some(row => row[key - keys[0]]?.proposed));
      const grid = visible.length ? keys.slice(keys.indexOf(visible[0]), keys.indexOf(visible.at(-1)) + 1) : [];
      function line(label, cell, header = false) {
        const tr = element('tr', null, table);
        const rowLabel = element('th', label, tr);
        rowLabel.scope = 'row';
        for (const key of grid) {
          const td = element(header ? 'th' : 'td', null, tr);
          if (header) td.scope = 'col';
          cell(td, key);
        }
      }
      line('Клавиша', (cell, key) => {
        cell.textContent = key === segment.center ? '◎ ' + pitch(key) : pitch(key);
        if (key === segment.center) cell.classList.add('pm-center');
      }, true);
      line('Вся рука', (cell, key) => {
        const count = side.globalHeat[key] ?? 0;
        cell.textContent = String(count);
        if (count) cell.style.backgroundColor = `rgba(119, 89, 190, ${count / Math.max(...Object.values(side.globalHeat))})`;
      });
      line('Этот участок', (cell, key) => {
        const count = segment.heat[key] ?? 0;
        cell.textContent = String(count);
        if (count) cell.style.backgroundColor = `rgba(119, 89, 190, ${count / Math.max(...Object.values(segment.heat))})`;
      });
      if (frame) for (const [finger, row] of Object.entries(frame.rows)) line('Палец ' + finger, (cell, key) => {
        const value = row[key - keys[0]];
        cell.className = 'pm-' + value.zone;
        cell.textContent = {green:'●', yellow:'◐', red:'×', gray:'?'}[value.zone];
        cell.title = [zones[value.zone], value.evidence, value.source, value.reason].filter(Boolean).join(' · ');
        cell.setAttribute('aria-label', cell.title);
      });
      const evidence = element('details', null, inspection);
      element('summary', 'Атаки, смены и удержания этого участка', evidence);
      const list = element('ol', null, evidence);
      list.start = segment.startLayer + 1;
      for (const layer of segmentLayers) element('li', `${layer.atQ} · ${layer.attackIds.join(', ')} · ${reasons[layer.reason]} · ${layer.status}` +
        (layer.heldIds.length ? ' · удержания ' + layer.heldIds.join(', ') : ''), list);
    }
    inspect(0);
  }

  return () => {
    const next = getDocument();
    panel.hidden = !next;
    recalculate.disabled = !next;
    if (currentDocument === next) return;
    worker?.terminate();
    worker = null;
    currentDocument = next;
    report = next?.run?.positionMap;
    status.textContent = '';
    if (report) panel.open = true;
    render();
  };
}
