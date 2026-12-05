/* Thin localized entry loader; the runtime, Import and Main code are shared. */
(async function(){'use strict';const P=Play12Routes,lang=document.documentElement.lang==='ru'?'ru':'en',kind=P.kind(location.pathname);window.__PLAY12_LOCALE__=lang;window.__PLAY12_MAIN__=kind==='main';if(kind==='tutorial'&&sessionStorage.getItem('play12.tutorial.locale-resume')==='true'){window.__PLAY12_TUTORIAL_LOCALE_RESUME__=true;sessionStorage.removeItem('play12.tutorial.locale-resume');}
const load=src=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=reject;document.head.append(s);});
if(kind==='main'){await load('/MVP/editor/core.js?v=refine-14');await load('/MVP/main/data.js?v=en-routes-1');const q=new URLSearchParams(location.search);if(!q.has('composition')){const id=Play12MainData.workspace().activeId;if(id&&await Play12Editor.Store.get(id)){q.set('composition',id);history.replaceState(null,'',location.pathname+'?'+q+location.hash);}}}
const endpoint=kind==='import'?'/MVP/import/page.html':'/MVP/renderer/playback.html';const response=await fetch(endpoint+(kind==='import'?'?v=design-v1':'?v=glass-1'));if(!response.ok)throw Error('HTTP '+response.status);let source=await response.text();
const base=kind==='import'?'/MVP/import/':'/MVP/renderer/';source=source.replace(/<html lang="[^"]+">/,'<html lang="'+lang+'">').replace('<head>','<head><link rel="canonical" href="https://play12.pro'+P.path(kind,lang)+'"><meta name="robots" content="noindex"><base href="'+base+'"><script>window.__PLAY12_LOCALE__="'+lang+'";window.__PLAY12_MAIN__='+String(kind==='main')+';<\/script><script src="/MVP/routes.js?v=en-routes-1"><\/script><script src="/MVP/ui-locale.js?v=import-workflow-1"><\/script>');
if(kind==='tutorial')source=source.replace(/(play12-(?:i18n|onboarding|round-board)\.js)\?v=stage23[35]/g,'$1?v=stage236');
if(kind==='tutorial')source=source
  .replace(/((?:play12-onboarding\.(?:js|css)|tutorial-layout\.(?:js|css))\?v=)[^"']+/g,'$1tutorial-correction-v1')
  .replace('cards-svg-theme.js?v=approved-strips-1','cards-svg-theme.js?v=cards-modular-1')
  .replace('piano-view.js?v=mobile-1','piano-view.js?v=tutorial-correction-v1')
  .replace('play12-buttons.css?v=1','play12-buttons.css?v=design-v1')
;
if(kind==='main')source=source.replace('../editor/core.js?v=stage242','../editor/core.js?v=refine-14').replace('play12-playback.css?v=stage235','play12-playback.css?v=refine-14').replace('play12-round-board.js?v=stage235','play12-round-board.js?v=main-round-progress-1').replace('<span id="progress-head" class="playback-progress-head" aria-hidden="true"></span>','').replace('cards-svg-theme.js?v=approved-strips-1','cards-svg-theme.js?v=cards-modular-1').replace('piano-view.js?v=mobile-1','piano-view.js?v=cards-modular-1').replace('training-zones.js?v=stage232','training-zones.js?v=midi-range-adaptation-1').replace('play12-round-navigator.js?v=stage242','play12-round-navigator.js?v=main-empty-1').replace('play12-playback.js?v=note-legibility','play12-playback.js?v=main-empty-1').replace('web-midi-diagnostic.js?v=midi-voice-1','web-midi-diagnostic.js?v=midi-range-adaptation-1').replace('play12-renderer.js?v=note-legibility','play12-renderer.js?v=main-empty-1').replace('</head>','<link rel="stylesheet" href="/assets/play12-dialog.css?v=import-workflow-1"><script src="/assets/play12-dialog.js?v=import-workflow-1"><\/script><link rel="stylesheet" href="/MVP/main/main.css?v=import-workflow-1"><link rel="stylesheet" href="/MVP/renderer/training-shell.css?v=1.4.3"><link rel="stylesheet" href="/MVP/renderer/training-zones.css?v=zero-board-1"><link rel="stylesheet" href="/MVP/renderer/training-corrections.css?v=1.4.3"><link rel="stylesheet" href="/MVP/renderer/training-viewport.css?v=1.4.3"></head>').replace('</body>','<script src="/MVP/main/data.js?v=en-routes-1"><\/script><script src="/MVP/main/editing-adapter.js?v=1.3"><\/script><script src="/MVP/main/range-adaptation.js?v=refine-14"><\/script><script src="/MVP/main/main.js?v=main-empty-1"><\/script></body>');
if(kind==='main'||kind==='tutorial')source=source.replace(
  /((?:\bplay12-(?:playback\.(?:js|css)|renderer\.js|round-navigator\.js|coach\.js|onboarding\.(?:js|css)|i18n\.js)|web-midi-diagnostic\.js|training-zones\.js|tutorial-layout\.(?:js|css)|main\.css)\?v=)[^"']+/g,
  '$1unified-training-1'
);
if(kind==='tutorial')source=source.replace(
  /((?:play12-(?:onboarding|round-board|coach|i18n|playback)\.js|tutorial-layout\.(?:js|css))\?v=)[^"']+/g,
  '$1open-tutorial-1'
);
if(kind==='main'||kind==='tutorial')source=source
  .replace('<header class="mvp-site-header">','<header class="mvp-site-header play12-glass-header" data-play12-header>')
  .replace('<a class="mvp-logo-link" href="/" aria-label=', '<a class="mvp-logo-link" href="'+(lang==='ru'?'/ru/':'/')+'" aria-label=')
  .replace(/play12-buttons\.css\?v=[^"']+/g,'play12-buttons.css?v=glass-1')
  .replace(/((?:training-zones\.(?:js|css)|piano-view\.js|tutorial-layout\.js|main\.js)\?v=)[^"']+/g,'$1glass-1')
  .replace('</head>','<link rel="stylesheet" href="/assets/play12-header.css?v=glass-1"><link rel="stylesheet" href="/MVP/renderer/training-glass.css?v=1"><script defer src="/assets/play12-header.js?v=design-v1"><\/script></head>');
// Use one controller version on both training routes after the route-specific rewrites.
source=source.replace(/(play12-playback\.js\?v=)[^"']+/g,'$1practice-timing-1');
document.open();document.write(source);document.close();
})().catch(e=>{document.body.textContent=(document.documentElement.lang==='ru'?'Не удалось открыть Play12: ':'Could not open Play12: ')+e.message;});
