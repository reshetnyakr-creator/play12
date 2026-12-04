# Play12 Unified Design System v1.0

## Подключение общих компонентов

| Область | Источник | Правило для новых страниц |
| --- | --- | --- |
| Цвета действий, Inter, размеры примитивов, рамки, отступы, focus и motion | [assets/play12-buttons.css](../../assets/play12-buttons.css) | Подключить базовую таблицу. Выбирать семантику через button, a.button и существующий primary-вариант. Использовать play12-action для общей геометрии и play12-field для текстового поля. Навигация с клавиатуры опирается на :focus-visible. |
| Header | [assets/play12-header.css](../../assets/play12-header.css), [assets/play12-header.js](../../assets/play12-header.js) | Добавить data-play12-header к существующей шапке; оставить ссылки страницы, штатные классы логотипа и языка. Подключить CSS после локальной оболочки, JS с defer. Скрипт измеряет высоту viewport и базовую линию. Меню MVP без шапки. Main сохраняет свой исходный scoped layout. |
| Диалоги | [assets/play12-dialog.css](../../assets/play12-dialog.css), [assets/play12-dialog.js](../../assets/play12-dialog.js) | Использовать dialog.play12-dialog с aria-labelledby на существующий заголовок и play12-dialog-actions для действий. Вызывать Play12Dialog.open, оставляя смысл подтверждения и закрытия в контроллере страницы. |
| Информационный контент | [assets/play12-content.css](../../assets/play12-content.css) | Использовать для CTA, оглавления и выбора PDF. Размеры чтения, иллюстрации и текст остаются у страниц. |
| Компоновка обучения | [MVP/main/main.css](../../MVP/main/main.css), [training-zones.js](../../MVP/renderer/training-zones.js), [MVP/mobile-tablet.js](../../MVP/mobile-tablet.js) | Локальные правила. Не переносить размеры нотного поля, Practice, Playback и клавиатуры в общую тему. Tutorial сохраняет собственную последовательность и видимость панелей. |

Общие переменные базируются на Main и утверждённых окнах импорта. Цвет подсказки, цвет музыкальной ленты, Playline и состояние MIDI остаются отдельными ролями. CSS-слой play12-buttons хранит важные объявления цвета и фокуса. Местные исключения вроде Hover отдельных сегментов Practice продолжают выигрывать в прежнем каскаде. При изменении базового ресурса проверять Main в одинаковом состоянии и дополнительно проверять потребителя в RU и EN. Версии URL обновлять на изменённой странице, если ресурс кешируется.
