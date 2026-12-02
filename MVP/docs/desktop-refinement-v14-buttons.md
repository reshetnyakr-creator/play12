# Play12 Global Button System v1.0

| Route family in RU and EN | Primary | Secondary |
| --- | --- | --- |
| Home | Try Play12 | Read Manual, download, language dialog choices and close |
| Cards | Existing marked primary actions | Card downloads and other button links |
| Manual | Existing marked primary actions | Section toggles and button links |
| Manifesto, Practice, Intermediate | Existing marked primary actions | Any action buttons. Navigation links keep their text style |
| MVP Menu | Play and Tutorial | Settings retains its disabled state |
| Tutorial and Onboarding | Start, Continue, proceed, confirm calibration and complete | Skip, help, alternatives, step controls and retry where already secondary |
| Import | Upload, confirm part, save, Got it | Alternate source, cancel and diagnostic export |
| MVP Main and Playback | Play, Save, active selections, recommended adaptation | Pause, Restart, library actions, round and tempo arrows, range settings and other alternatives |
| Fingering Editor and review routes | Save, recalculate and confirm | Undo, redo, alternate fingers, cancel and secondary editor actions |
| MIDI and modal dialogs | Enable MIDI, recalculate, recommended action, Got it | Disconnect, calibration alternatives, keep current fingering and secondary actions |

The shared stylesheet classifies existing button-shaped links and file picker labels, native action buttons and explicitly marked controls. Active toggles retain a separate inset outline. The two variants share the home page's 250 ms ease transition. Hover requires a fine pointing device and reduction of motion follows system settings. Ordinary navigation, musical glyphs, progress indicators, zero and navigator readouts, MIDI status lamps and Function key drawings retain their own styling. The specialized import help control retains its orange outline at rest.

## Contrast measurements

WCAG 2.2 criterion 1.4.3 requires 4.5:1 for ordinary text and 3:1 for large text. The specified colors have these ratios, computed using sRGB relative luminance.

| Text | Background | Ratio |
| --- | --- | ---: |
| `#111111` | `#CEF932` | 15.48:1 |
| `#111111` | `#F5F5F5` | 17.32:1 |
| `#FFFFFF` | `#E96E40` | 3.10:1 |
| `#111111` | `#E96E40` | 6.09:1 |

White hover text therefore misses AA for ordinary text. The approved hover colors are retained. Using the established dark ink for hover text would meet the ordinary text threshold. The lime border on the light background is 1.12:1, so that border alone cannot provide the 3:1 required by criterion 1.4.11 when a boundary is necessary to identify the control.

- [WCAG 2.2 Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum)
- [WCAG 2.2 Non-text Contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast)
