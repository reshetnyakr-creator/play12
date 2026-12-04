# 02. Реестр страниц

На исходном коммите e713319f71ee2c34dc44e7c2555b54f5ce9b3186 подтверждены 20 канонических адресов на play12.pro. Браузер дополнительно открыл те же страницы на локальной копии коммита, в RU и EN на пяти профилях экрана. [Журнал HTTP](evidence/production.tsv) · [Браузерные данные](evidence/browser.json.gz).

| Страница | RU | EN | Назначение, исходники и визуальные зависимости |
| --- | --- | --- | --- |
| Главная | [/ru/](https://play12.pro/ru/) | [/](https://play12.pro/) | index.html и ru/index.html. Знакомство с методом, меню, учебник и скачивание PDF через локальный диалог. Шапка, hero, локальный inline CSS и JS, mobile-tablet.css/js и общий CSS кнопок. Hero меняет сетку на 1100, 920 и 720 px. |
| Учебник | [/ru/manual.html](https://play12.pro/ru/manual.html) | [/manual.html](https://play12.pro/manual.html) | Парные manual.html. Оглавление, якоря, таблицы и примеры из assets/manual. Inline CSS, общий слой кнопок и адаптивный CSS. Ширина текста и размер иллюстраций относятся к учебной странице. |
| Продолжение учебника | [/ru/intermediate.html](https://play12.pro/ru/intermediate.html) | [/intermediate.html](https://play12.pro/intermediate.html) | Парные intermediate.html. Вводная страница следующего уровня. Локальная editorial-компоновка, общий слой кнопок и адаптивный CSS. |
| Практика, публичная страница | [/ru/practice.html](https://play12.pro/ru/practice.html) | [/practice.html](https://play12.pro/practice.html) | Парные practice.html. Информационная страница, отдельная от Practice Board. Локальная editorial-компоновка, общий слой кнопок и адаптивный CSS. |
| Манифест | [/ru/manifesto.html](https://play12.pro/ru/manifesto.html) | [/manifesto.html](https://play12.pro/manifesto.html) | Парные manifesto.html. Авторский текст, отдельные стили публикации, общий слой кнопок и адаптивный CSS. |
| Карточки | [/ru/cards.html](https://play12.pro/ru/cards.html) | [/cards.html](https://play12.pro/cards.html) | Парные cards.html. Инструкция, превью уровней 1–3, скачивание A3 из assets/cards. Inline CSS, общий слой кнопок и адаптивный CSS. |
| Меню начала | [/ru/MVP/menu/](https://play12.pro/ru/MVP/menu/) | [/MVP/menu/](https://play12.pro/MVP/menu/) | Парные MVP/menu/index.html. Play, Tutorial и отключённое Settings. entry-menu.css, play12-onboarding.css, общий слой кнопок и routes.js. Действия центрированы в колонке до 320 px, язык закреплён справа вверху. |
| Tutorial | [/ru/MVP/tutorial/](https://play12.pro/ru/MVP/tutorial/) | [/MVP/tutorial/](https://play12.pro/MVP/tutorial/) | Парные страницы загрузки, entry.js → renderer/playback.html. Уроки, Spotlight, тренировочные зоны, tutorial-layout.css, onboarding и MIDI. Оболочка меняется по этапу и ориентации. |
| Main | [/ru/MVP/main/](https://play12.pro/ru/MVP/main/) | [/MVP/main/](https://play12.pro/MVP/main/) | Парные страницы загрузки, entry.js → renderer/playback.html. main.js/css, TrainingZones, клавиатура, локальная библиотека, редактор и диалоги. Эталон. Трёхзонная рабочая компоновка и мобильные панели. |
| Импорт | [/ru/MVP/import/](https://play12.pro/ru/MVP/import/) | [/MVP/import/](https://play12.pro/MVP/import/) | Парные страницы загрузки, entry.js → import/page.html + editor/import.js. Два шага, ввод названия, выбор партии/аппликатуры, справка, Worker и IndexedDB. Общие диалоги и кнопки, локальная шапка и стили шага. |

Относительные пути без префикса ru/ обозначают EN. Статические страницы повторяют селекторы header, .logo-img и .language-switch в обеих версиях. У MVP загружаемые шаблоны и UI-логика общие. [Загрузчик](../../MVP/entry.js) · [Маршруты RU/EN](../../MVP/routes.js) · [Строки импорта и Main](../../MVP/ui-locale.js).

## Служебные и исторические URL

| URL или дерево | Назначение |
| --- | --- |
| /MVP/, /MVP/ru/ | Алиасы на EN/RU Tutorial, сохраняют query и hash. |
| /MVP/editor/, /ru/MVP/editor/ | Алиасы на EN/RU Import. Модули в MVP/editor также используются как рабочие зависимости. |
| /MVP/import/page.html | Загружаемый шаблон. Оболочка импорта подключает язык и маршруты. |
| /MVP/renderer/playback.html | Шаблон и самостоятельный технический вход с параметрами композиции, предпросмотра или проверки. |
| /MVP/renderer/when-the-saints-review.html, /MVP/renderer/when-the-saints-manual-review.html | Служебные окна проверки партитуры. |
| MVP/tests/editor-browser.html, MVP/tests/browser/mobile-acceptance.html | Испытательные страницы. |
| MVP/docs/wip-emergency-20261119/mac-workspace/ | Архивные снимки, включая копии пользовательских маршрутов. |
| assets/pdf/, assets/cards/ | Загружаемые ресурсы, включая руководство и карточки. |

Граница реестра охватывает канонические HTML-страницы и обнаруженные служебные входы. Прямые URL PDF, изображений и диагностических вариантов не образуют самостоятельные страницы дизайн-системы.
