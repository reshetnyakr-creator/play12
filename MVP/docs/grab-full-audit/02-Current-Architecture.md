# Текущая архитектура

```mermaid
flowchart LR
  A["MusicXML/MXL"] --> B["Ноты и метрическая карта"]
  B --> C["Исполнительское время"]
  C --> D["SVG: ряды и ноты"]
  C --> E["Playback / Practice"]
```

| Этап | Контракт и источник |
|---|---|
| Распаковка и импорт | [mxl.js](../../editor/mxl.js#L1), [core.js:175](../../editor/core.js#L175), [311–377](../../editor/core.js#L311). XML divisions и курсоры backup/forward → абсолютные рациональные четверти Q. Границы берутся из любого события выбранной партии, в том числе пауз |
| Метрическая карта | [metricRound 264–310](../../editor/core.js#L264). Письменные start/end, pulseUnit, metricPhase, defaultSubdivisions, counts. `subdivisions` хранит одновременно кандидатные обозначения и незаполненные координаты событий |
| Время исполнения | [realizeFermatas](../../editor/core.js#L36). Исполнительские раунды/holds. [metricSidecar](../../editor/core.js#L873) восстанавливает карту старого документа только при совпадении музыкального времени; возможен fallback |
| Выбор Grab | [MAIN_GRIDS](../../renderer/play12-playback.js#L1736), [обработчик](../../renderer/playback.html#L709). Main 1/4→1/8→1/16→1/32→1/4. Скрытый select и localStorage; общий контроллер вне Main поддерживает также 1/64 |
| Ряды и обозначения | [renderPlay12](../../renderer/play12-renderer.js#L130), [metricRounds](../../renderer/play12-renderer.js#L262), [Grab и blend](../../renderer/play12-renderer.js#L293), [fallback](../../renderer/play12-renderer.js#L355). SVG рисует один и тот же прямоугольник по высоте для всех 11 колонок, затем добавляет текст |
| Ноты и окно | [рендерер](../../renderer/play12-renderer.js#L426), [renderWindowed](../../renderer/play12-renderer.js#L558), [replaceSvg](../../renderer/play12-playback.js#L478). Ноты идут по своим координатам; вырез окна ограничивает видимую сетку |
| Воспроизведение и Practice | [refresh](../../renderer/playback.html#L718) запоминает позицию, вызывает pauseImmediate, вычисляет effective и musicSchedule, заменяет SVG и снова ставит паузу в исходной позиции. [pauseImmediate](../../renderer/play12-playback.js#L1123) прекращает звук и очищает эффекты. [tick](../../renderer/play12-playback.js#L1690) работает с четвертями и очередью контактов |

## История
 
- [d080aa3](https://github.com/reshetnyakr-creator/play12/commit/d080aa37be1a4f7ff4c105f7e57d06d27f554bb9) фиксирует восстановленный общий цикл ×1/×2/×4/×8 для RU/EN; в дереве присутствует mainGridState. Более ранний первичный прототип не атрибутирован.

- [8127ff3](https://github.com/reshetnyakr-creator/play12/commit/8127ff355e781e1232c9b7574582b8133022aa76). До G разрешение меняло вертикальную проекцию, метрический фон имел фиксированное число рядов от размера. Доказательство для этого состояния — удалённая/неизменённая ветка алгоритма в диффе первого релиза.
- [26c50fd](https://github.com/reshetnyakr-creator/play12/commit/26c50fdb0b1db7da59bfa077a14c35e410877838). Сохранённая линия v1.6. Собственный дифф этого коммита про форшлаги и E01. Сравнение с 8127ff3 показывает два коммита; в дереве 26c50fd уже присутствуют grabMetricDetail и объединение count.subdivisions. Следовательно, дефект появился в сохранённой линии G до публикации и не был внесён коммитом E01.
- [f894243](https://github.com/reshetnyakr-creator/play12/commit/f894243e3499f08448ab5397afe5e2422df0bc2c). В опубликованном диффе одновременно появились регулярная сетка Grab и добавление подписанных границ карты при stepQ<1. Здесь установлена первая опубликованная причина D02.
- [5eaa153](https://github.com/reshetnyakr-creator/play12/commit/5eaa153afacfb84be53bbe58ae0472e8af601fe0). Добавил RU И на 1/4 и А на 3/4 доли. Объединение двух семейств осталось. Это объясняет полную последовательность D02 в актуальном main.
- [b43899b](https://github.com/reshetnyakr-creator/play12/commit/b43899b66c367ec1429882a6fa980e07eae0c005). Карточки клавиатуры и cache bust. Алгоритм Grab из 5eaa153 сохраняется.
