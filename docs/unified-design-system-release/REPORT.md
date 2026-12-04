# Приёмка Play12 Unified Design System v1.0

Исходный SHA — e713319f71ee2c34dc44e7c2555b54f5ce9b3186. Ветка — feature/unified-design-system-v1. [Точка отката](https://github.com/reshetnyakr-creator/play12/tree/rollback/pre-unified-design-system-v1).

Промежуточные коммиты:

- A — [38c9082b20dcc324b1b105dce93284be67db2bb9](https://github.com/reshetnyakr-creator/play12/commit/38c9082b20dcc324b1b105dce93284be67db2bb9)
- B — [8e2d8325582ab0b0d0caf607561baf724df4cf08](https://github.com/reshetnyakr-creator/play12/commit/8e2d8325582ab0b0d0caf607561baf724df4cf08)
- C — [89a7840b7154eae2480755930d38cf2ab8ce5886](https://github.com/reshetnyakr-creator/play12/commit/89a7840b7154eae2480755930d38cf2ab8ce5886)

| Контроль | Результат |
| --- | --- |
| A01, A13–A14 | 20 локализованных адресов открыты в браузере. Пять основных размеров. Для 12 информационных адресов также 749/750 и 1279/1280 px. Отдельно проверена узкая шапка с fallback-шрифтом. |
| A02–A03 | Общий Header на информационных страницах, Tutorial и Import, исходная модель Main. Измеренные высоты информационных шапок — 63 / 57,39 / 81 / 64 / 64 px. Проверено отсутствие выхода видимых ссылок за границы шапки и пересечения с логотипом. |
| A04–A07 | Общие переменные и правила состояний. Меню проверено мышью, касанием и Tab. Оранжевый Hover доступного действия не меняет его прямоугольник; Settings остаётся disabled. |
| A08–A10 | PDF-диалог и общие окна импорта. Начальный фокус на заголовке, видимый клавиатурный фокус, Escape и ссылки PDF. |
| A11–A12 | Поле названия импорта и кнопка редактирования используют общие примитивы; Pencil взят из Main. Цветовые переходы продолжают использовать .25s ease и prefers-reduced-motion. |
| A15–A17 | Текст всех 12 страниц совпадает с исходным. Ссылки и download-атрибуты сравнены, два PDF учебника и три карточки A3 ответили HTTP 200. Раскрытие оглавления и маршруты меню проверены. |
| A18 | В RU и EN проверены выбор партии и источника аппликатуры, шаг с названием, Back, сохранение и открытие Main. |
| A19 | 60 комбинаций этапа, размера и локали в контрольной матрице Tutorial. Сопоставлены сохранённый этап, параметры Practice, темп, раунды, ноты и видимость шапки до и после. |
| A20–A24 | Пустой и заполненный Main, Practice Hover и уровни Grab сопоставлены с исходной версией. Дополнительно пройден Main geometry baseline на пяти ширинах. |
| A25–A27 | Изменения ограничены ресурсами оформления и их подключением. Алгоритмы, маршруты, образовательное содержание, шаблоны Play12-карточек и библиотеки обработки данных оставлены исходными. Архитектуру и локальные границы описывает [ARCHITECTURE.md](ARCHITECTURE.md). |

## Регрессия и ограничения

JavaScript 344/344. Python 9/9. Дополнительно пройдены браузерные скрипты Import Workflow, Main Empty Library, Main Geometry Baseline и Tutorial RU/EN audit (60 сценариев). Два дополнительных старых браузерных скрипта воспроизвели одинаковые остановки на исходном и кандидатном коммитах: tutorial-functional ожидает переход practice-info → ready, tutorial-state-isolation ожидает видимую кнопку продолжения. Для запуска старых скриптов в этой сборке Chromium сняты устаревшие флаги single-process/no-zygote в локальных копиях; содержательные проверки сохранены. Физические устройства и MIDI-инструмент не использовались. Повторный захват Main RU в обычных пустом и заполненном состояниях совпал попиксельно. В отдельных остальных кадрах различалась растеризация границ и лент, а измеренная геометрия, события и параметры Grab совпали.

## Снимки браузера и замеры

| Серия | RU | EN |
| --- | --- | --- |
| Шесть информационных страниц «до / после» | [RU](evidence/information-ru.webp) | [EN](evidence/information-en.webp) |
| Меню, Import, Tutorial, Main и Practice | [RU](evidence/mvp-ru.webp) | [EN](evidence/mvp-en.webp) |
| Шесть этапов Tutorial | [RU](evidence/tutorial-ru.webp) | [EN](evidence/tutorial-en.webp) |
| Планшет и телефон | [RU](evidence/adaptive-ru.webp) | [EN](evidence/adaptive-en.webp) |
| Шапка, PDF и состояния кнопок | [RU](evidence/header-buttons-ru.webp) | [EN](evidence/header-buttons-en.webp) |
| Окна и два шага импорта | [RU](evidence/import-dialogs-ru.webp) | [EN](evidence/import-dialogs-en.webp) |

[Замеры информационных страниц](evidence/information.json.gz) · [Интерактивная матрица](evidence/interactive-matrix.json.gz).

Перечень изменённых файлов доступен в [сравнении исходного коммита с веткой](https://github.com/reshetnyakr-creator/play12/compare/e713319f71ee2c34dc44e7c2555b54f5ce9b3186...feature/unified-design-system-v1).
