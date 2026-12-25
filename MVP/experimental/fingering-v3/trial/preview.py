#!/usr/bin/env python3
"""Run the pinned Play12 experimental preview on the local Mac."""
import argparse
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tarfile
import tempfile
from urllib.parse import urlsplit
from urllib.request import urlopen
import webbrowser

BASELINE = "f81923a410ed05e1321866b87c66107e14cd8a1d"
REVISION = BASELINE
MODE = "experimental-v3"
ARCHIVE = f"https://codeload.github.com/reshetnyakr-creator/play12/tar.gz/{REVISION}"
CACHE = Path.home() / "Library" / "Caches" / "Play12-FE30"
OPTIONS = f"options:{{beamWidth:16,maxStates:250000,budgetPortions:[250000,250000,250000],commit:'{REVISION}'}}"
EXPORTS = """
const trialExport = element('details',null,{class:'main-tools'});
trialExport.append(element('summary',t('Апробация Play12 · экспорт и карты')));
function exportTrialFingering(edited) {
  if (!doc?.run?.decisionTrace) throw Error(t('Сначала импортируйте мелодию'));
  const effective = edited ? E.effective({...doc}) : null;
  const fingers = effective
    ? Object.fromEntries(E.events(effective).map(note=>[note.id,note.method.finger]))
    : doc.run.assignments;
  download(edited?'play12-trial-edited.json':'play12-trial-automatic.json',{
    schema:'play12-fingering-trial/1',version:doc.run.version,commit:doc.run.decisionTrace.commit,
    kind:edited?'edited':'automatic',title:doc.title,sourceHash:doc.sourceHash,
    profile:doc.run.decisionTrace.profile,libraries:doc.run.decisionTrace.libraries,
    search:Object.fromEntries(Object.entries(doc.run.decisionTrace.hands)
       .map(([hand,h])=>[hand,h.selection?.configuration??null])),
    revision:doc.revision,hasUnsavedEdits:edited&&dirty,
    manual:edited?doc.manual:{},
    notes:E.events(doc.score).map(note=>({id:note.id,midi:note.pitch?.midi??null,
      hand:note.hand,onsetQ:note.editor_onset_q,durationQ:note.duration_quarters,
      sourceFinger:note.source_fingering??null,finger:fingers[note.id]??null,
      automaticProvenance:doc.run.details?.[note.id]?.evidence??null,
      fingerSource:edited&&Object.hasOwn(doc.manual,note.id)?'manual':'automatic'}))
  });
}
trialExport.append(
  button(t('Автоматическая аппликатура · JSON'),()=>exportTrialFingering(false)),
  button(t('Исправленная аппликатура · JSON'),()=>exportTrialFingering(true)),
  button('Decision Trace JSON',()=>{
    if (!doc?.run?.decisionTrace) throw Error(t('Сначала импортируйте мелодию'));
    download('play12-trial-decision-trace.json',doc.run.decisionTrace);
  })
);
const mapsButton=button('MS Map / Position Map',()=>{
  const trace=doc?.run?.decisionTrace;
  if(trace?.architecture!=='ms-pm/1'){trialOutput.textContent='Карты доступны после расчёта v3.0.';return;}
  const summaries=Object.fromEntries(Object.entries(trace.hands).map(([id,hand])=>[id,
    hand.maps.find(m=>m.id===hand.selectedMap)??null]));
  trialOutput.textContent=JSON.stringify(summaries,null,2);
});
const attackId=element('input',null,{placeholder:'ID атаки, например P1.m0.e2','aria-label':'ID атаки'});
const trialOutput=element('pre',null,{style:'white-space:pre-wrap;overflow:auto;max-height:50vh'});
const inspectButton=button(t('Показать решение для атаки'),()=>{
  const trace=doc?.run?.decisionTrace, id=attackId.value.trim();
  const attack=trace?.attacks[id], decision=trace?.decisions[id];
  if(!attack||!decision){trialOutput.textContent='Атака с таким ID не найдена.';return;}
  const hand=trace.hands[attack.hand];
  trialOutput.textContent=JSON.stringify({attack,decision,brick:trace.motorCandidates[decision.brickId],
    position:trace.groups[decision.positionId],layer:hand.decisionLayers[decision.layer],
    candidates:hand.candidateLayers?.[decision.layer],basis:hand.selection?.basis,
    alternatives:hand.selection?.alternatives.map(a=>({id:a.id,mapId:a.mapId,finger:a.assignments[id]}))},null,2);
});
const alternativeButton=button(t('Альтернативные маршруты · JSON'),()=>{
  const hands=doc?.run?.decisionTrace?.hands;
  if(!hands||doc.run.decisionTrace.architecture!=='ms-pm/1')return;
  download('play12-trial-alternatives.json',Object.fromEntries(Object.entries(hands)
    .map(([id,h])=>[id,h.selection?.alternatives??[]])));
});
trialExport.append(mapsButton,attackId,inspectButton,alternativeButton,trialOutput);
center.append(trialExport);
"""


def cached_checkout():
    target = CACHE / REVISION
    if (target / ".preview-revision").is_file() and (target / ".preview-revision").read_text() == REVISION:
        return target
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as temporary:
        temp = Path(temporary)
        archive = temp / "snapshot.tar.gz"
        print(f"Загружаю Play12 {REVISION[:7]} с GitHub…", flush=True)
        with urlopen(ARCHIVE, timeout=60) as incoming, archive.open("wb") as outgoing:
            shutil.copyfileobj(incoming, outgoing)
        snapshot = temp / "checkout"
        with tarfile.open(archive, "r:gz") as source:
            for item in source:
                parts = PurePosixPath(item.name).parts
                if not parts or parts[0] != f"play12-{REVISION}" or ".." in parts:
                    raise RuntimeError("Неожиданный путь в архиве GitHub.")
                path = snapshot.joinpath(*parts[1:])
                if item.isdir():
                    path.mkdir(parents=True, exist_ok=True)
                elif item.isfile():
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with source.extractfile(item) as incoming, path.open("wb") as outgoing:
                        shutil.copyfileobj(incoming, outgoing)
                else:
                    raise RuntimeError("Неподдерживаемый тип файла в архиве.")
        engine_dir = "fingering-v21" if MODE == "experimental-v21" else "fingering-v3"
        if not (snapshot / "MVP/experimental" / engine_dir / "engine.mjs").is_file():
            raise RuntimeError("В архиве отсутствует выбранная версия FE.")
        (snapshot / ".preview-revision").write_text(REVISION)
        try:
            snapshot.rename(target)
        except OSError:
            if not (target / ".preview-revision").is_file():
                raise
    return target


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise RuntimeError("Снимок Play12 отличается от проверенного.")
    return text.replace(old, new, 1)


def build_pm_overlays(root):
    import_script = (root / "MVP/editor/import.js").read_text(encoding="utf-8")
    main_script = (root / "MVP/main/main.js").read_text(encoding="utf-8")
    start = import_script.index("function calculate(score){")
    end = import_script.index("async function prepare(){", start)
    import_script = import_script[:start] + '''function calculate(score) {
      return new Promise((resolve, reject) => {
        const worker = new Worker('/MVP/experimental/fingering-v3/personal-pm-worker.mjs', {type:'module'});
        const timer = setTimeout(() => { worker.terminate(); reject(Error('Превышено время расчёта PM')); }, 120000);
        function finish(error, run) {
          clearTimeout(timer);
          worker.terminate();
          if (error) reject(Error(error)); else resolve(run);
        }
        worker.onmessage = ({data}) => finish(data.error, data.run);
        worker.onerror = event => finish(event.message);
        worker.postMessage({score});
      });
    }
''' + import_script[end:]
    import_script = replace_once(import_script, "message(t('Расчёт аппликатуры…'));",
                                 "message(t('Расчёт физических позиций…'));")
    import_script = replace_once(import_script, "runs:[run],mode,manual", "runs:[run],mode:'personal-pm',manual")
    start = import_script.index("  journal.engine=run;")
    end = import_script.index("  return true;", start)
    import_script = import_script[:start] + '''  journal.engine={status:'PM_COMPLETE',attacks:run.positionMap.canonicalAttacks};
    $('warnings').textContent='';
    message(t('Позиционная карта подготовлена.'));
''' + import_script[end:]
    main_script = replace_once(main_script, "developer.append(traceButton);center.append(developer);",
        '''developer.append(traceButton);center.append(developer);
        let syncPersonalPM = () => {};
        import('/MVP/experimental/fingering-v3/trial/personal-pm-panel.mjs')
          .then(({attachPersonalPM}) => {syncPersonalPM=attachPersonalPM(tools,()=>doc,download);syncPersonalPM();}).catch(error);''')
    main_script = replace_once(main_script, "function sync(){if(!doc)", "function sync(){syncPersonalPM();if(!doc)")
    start = main_script.index("async function updateZeroFingering(){")
    end = main_script.index("\n}", start) + len("\n}")
    main_script = main_script[:start] + "async function updateZeroFingering(){}" + main_script[end:]
    return {"/MVP/editor/import.js": import_script.encode(), "/MVP/main/main.js": main_script.encode()}


def build_overlays(root):
    import_script = (root / "MVP/editor/import.js").read_text(encoding="utf-8")
    main_script = (root / "MVP/main/main.js").read_text(encoding="utf-8")
    import_script = replace_once(import_script, "v21=mode==='experimental-v21'", "v21=true")
    if MODE == "experimental-v3":
        for filename in ("import_script", "main_script"):
            if filename == "import_script":
                import_script = import_script.replace("fingering-v21/worker", "fingering-v3/worker").replace("'experimental-v21'", "'experimental-v3'")
            else:
                main_script = main_script.replace("fingering-v21/worker", "fingering-v3/worker").replace("'experimental-v21'", "'experimental-v3'")
    import_script = replace_once(
        import_script, "worker.postMessage({score,config,locks:{},detailed:developer});",
        f"worker.postMessage({{score,config,locks:{{}},detailed:developer,{OPTIONS}}});"
    )
    import_script = replace_once(import_script, "score.editor.metricMap.sourceHash=sourceHash;",
        "score.editor.metricMap.sourceHash=sourceHash;if(run.decisionTrace)run.decisionTrace.sourceHash=sourceHash;")
    if MODE == "experimental-v3":
        main_script = replace_once(main_script, "const traceButton=button('Decision Trace JSON'", "const traceButton=button('Скачать полный отчёт'")
        main_script = replace_once(main_script, "if(trace) download('play12-decision-trace.json',trace);",
            """if(trace) {
              const exported=trace.implementation
                ? {...trace,editorOverlay:{manual:doc.manual??{},sourceHash:doc.sourceHash??null}}
                : trace;
              download(trace.implementation?'play12-fe30-full-report.json':'play12-decision-trace.json',exported);
            }""")
        main_script = replace_once(main_script, "developer.hidden=!dev;", "developer.hidden=false;")
        main_script = replace_once(main_script, "developer.append(traceButton);center.append(developer);",
            "developer.append(traceButton);developer.open=true;center.append(developer);")
    else:
        main_script = replace_once(main_script, "center.append(developer);", "center.append(developer);" + EXPORTS)
    main_script = replace_once(
        main_script, "worker.postMessage({score:current.score,config,locks:current.manual,transpose:delta});",
        f"worker.postMessage({{score:current.score,config,locks:current.manual,transpose:delta,{OPTIONS}}});"
    )
    data_script = (root / "MVP/main/data.js").read_text(encoding="utf-8")
    data_script = data_script.replace("'experimental-v21'", "'experimental-v21','experimental-v3'")
    return {"/MVP/editor/import.js": import_script.encode(), "/MVP/main/main.js": main_script.encode(),
            "/MVP/main/data.js": data_script.encode()}


class PreviewHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, overlays, **kwargs):
        self.overlays = overlays
        super().__init__(*args, **kwargs)

    def send_head(self):
        path = urlsplit(self.path).path
        if path == "/":
            self.send_response(302)
            self.send_header("Location", f"/ru/MVP/import/?fingering={MODE}")
            self.end_headers()
            return None
        if path in self.overlays:
            import io
            body = self.overlays[path]
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return io.BytesIO(body)
        return super().send_head()


def main():
    global MODE, REVISION, ARCHIVE, OPTIONS
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkout", type=Path, help=argparse.SUPPRESS)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--baseline", action="store_true")
    mode.add_argument("--personal-pm", action="store_true")
    parser.add_argument("--port", type=int)
    parser.add_argument("--engine-mode", choices=["A","B","C","D"], default="D")
    parser.add_argument("--max-states", type=int, default=250000, help="Бюджет на руку. Исчерпание явно отражается в отчёте.")
    parser.add_argument("--global-pm-off", action="store_true")
    parser.add_argument("--exact-pr-off", action="store_true")
    parser.add_argument("--revision", help=argparse.SUPPRESS)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if args.baseline:
        MODE = "experimental-v21"
    elif args.revision:
        REVISION = args.revision
    elif args.checkout:
        REVISION = subprocess.check_output(["git", "-C", str(args.checkout), "rev-parse", "HEAD"], text=True).strip()
    else:
        REVISION = Path(__file__).with_name("revision.txt").read_text().strip()
    if args.personal_pm:
        MODE = "personal-pm"
    if len(REVISION) != 40 or any(c not in "abcdef0123456789" for c in REVISION):
        parser.error("Требуется SHA из 40 шестнадцатеричных знаков")
    ARCHIVE = f"https://codeload.github.com/reshetnyakr-creator/play12/tar.gz/{REVISION}"
    if args.max_states < 0:
        parser.error("--max-states must be non-negative")
    OPTIONS = f"options:{{beamWidth:16,maxStates:{args.max_states},commit:'{REVISION}'"
    if MODE == "experimental-v3":
        OPTIONS += f",experimentalMode:'{args.engine_mode}',fullTrace:true,globalPM:{str(not args.global_pm_off).lower()},exactPR:{str(not args.exact_pr_off).lower()}"
    OPTIONS += "}"
    if args.checkout:
        root = args.checkout.resolve()
        revision = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
        if revision != REVISION:
            parser.error("--checkout требует чистую копию закреплённого коммита")
    else:
        root = cached_checkout()
    overlays = build_pm_overlays(root) if args.personal_pm else build_overlays(root)
    handler = functools.partial(PreviewHandler, directory=str(root), overlays=overlays)
    with ThreadingHTTPServer(("127.0.0.1", args.port if args.port is not None else (8782 if args.personal_pm else 8781 if args.baseline else 8780)), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Play12 {MODE} — {url}\nОстановить сервер: Control+C.", flush=True)
        if not args.no_browser:
            if os.uname().sysname == "Darwin":
                subprocess.run(["open", url], check=False)
            else:
                webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
