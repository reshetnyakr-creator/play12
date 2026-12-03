# Доказательства и воспроизведение

## Измерения

- [measurements.json](evidence/measurements.json) — 71 вход, 568 прогонов Chromium. Версии исходных произведений идентифицированы точными именами и SHA-256. Для Interstellar сохранены подробные результаты раундов 43–45 по каждому из восьми сочетаний. Исходные пользовательские партитуры в ветку не добавлены.
- [ui.json](evidence/ui.json) — 12 прогонов локальных штатных маршрутов Main, RU/EN для desktop 1024×768, 1440×900, 1920×1080, landscape tablet 1024×768 и portrait phone 390×844, плюс desktop DPR 1.25. Масштаб UI прошёл ×1→×2→×4→×8→×1, позиция на паузе осталась 129 q, сохранённый объект не изменился. При запущенном Clock на обоих языках Grab переводит его в остановленное состояние; при включённом Practice флаг режима и 80 BPM сохранились. Это не тест MIDI, звука или накопленного прогресса. DPR проверялся отдельно от browser zoom; последний не проверен.
- [audit.cjs](audit.cjs) — встроенный генератор синтетических партитур и независимое чтение SVG. [ui.cjs](ui.cjs) — запускает явный UI Grab в браузере с тестовыми данными из IndexedDB. Исходный MusicXML проходит штатный нормализатор; для UI импорта файл напрямую положен в библиотеку через существующий Store, поэтому операция загрузки файла через Import UI не аттестована.
- JS `node --test MVP/tests/test*.cjs` — 344/344. Python `python -m unittest discover -s MVP/tests -p 'test*.py'` — 9/9. Это результаты запуска, а не утверждение, что весь Grab исправен.

## Снимки Chromium

| Серия | ×1 | ×2 | ×4 | ×8 |
|---|---|---|---|---|
| Штатный Main RU, 1440×900 | [×1](evidence/main-ru-x1.png) | [×2](evidence/main-ru-x2.png) | [×4](evidence/main-ru-x4.png) | [×8](evidence/main-ru-x8.png) |
| Штатный Main EN, 1440×900 | [×1](evidence/main-en-x1.png) | [×2](evidence/main-en-x2.png) | [×4](evidence/main-en-x4.png) | [×8](evidence/main-en-x8.png) |
| Раунд 44 с измерениями, изолированный рендерер | [×1](evidence/interstellar-r44-x1.png) | [×2](evidence/interstellar-r44-x2.png) | [×4](evidence/interstellar-r44-x4.png) | [×8](evidence/interstellar-r44-x8.png) |

Снимки сделаны с одной позиции партитуры. Main показывает штатное окно вокруг позиции, поэтому виден также соседний материал. Исследовательский стенд фиксирует область раунда 44. В диагностических снимках при несовпадении выводятся ширины в четвертях и фактические подписи. Скриншоты не редактировались по содержанию; PNG сохранены с палитрой 128 цветов.

## Запуск

В корне checkout с Playwright и Chromium:

```bash
node MVP/docs/grab-full-audit/audit.cjs /path/to/score.xml /path/to/score.mxl
python -m http.server 8770
```

В другом терминале:

```bash
node MVP/docs/grab-full-audit/ui.cjs /path/to/interstellar-suite.musicxml
```

Внешний путь к Chromium или Playwright задаётся через `CHROMIUM` и `PLAYWRIGHT_MODULE`. В отчётном прогоне использован headless Chromium 131. Диагностический прогон сохраняет расхождения в JSON, даже если они ожидаемы для текущей реализации. Код завершения 0 означает выполнение прогона и сохранение данных.

## Открытые проверки

Browser zoom, физическое MIDI, синхронизация аудиовыхода, сохранение прогресса Practice после переключения Grab, границы активного повтора, повторное открытие, независимый browser screen matrix для всех партитур и восстановление старых документов без карты ещё не аттестованы. Оригиналы Believer и He's a Pirate не доступны. См. [05](05-Verification-Matrix.md) и [08](08-Acceptance-Contracts.md).
