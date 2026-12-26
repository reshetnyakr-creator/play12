// Canonical FE attack IDs follow the source note order, including consumed
// tie continuations. Bind those IDs to the verified MusicXML editor event IDs.
const direct = (node,name)=>Array.from(node?.children??[]).filter(n=>n.localName===name);
const value = (node,name,otherwise='')=>direct(node,name)[0]?.textContent.trim()||otherwise;
const pitchClasses={C:0,D:2,E:4,F:5,G:7,A:9,B:11};

export function attachSource(ref,editor){
  const {source,trackId}=ref.bundle,parsed=editor.parseMusicXML(source);
  const hand=ref.bundle.report.primary.hand;
  const handMap={}, native=new Map(), eventByAttack=new Map(), attackByEvent=new Map();
  const ties=new Map();
  let next=0;
  for(const part of direct(parsed.documentElement,'part')){
    const pid=part.getAttribute('id');
    ties.clear();
    for(const [mi,measure] of direct(part,'measure').entries()){
      const number=measure.getAttribute('number')??'';
      for(const [i,note] of direct(measure,'note').entries()){
        const eventId=pid+'.m'+mi+'.e'+i;
        const staff=value(note,'staff','1'),line=value(note,'voice','1');
        const track=pid+':'+staff;
        if(track===trackId) handMap[track]=hand;
        const p=direct(note,'pitch')[0];
        if(!p||direct(note,'grace').length||direct(note,'rest').length)continue;
        const midi=(Number(value(p,'octave'))+1)*12+pitchClasses[value(p,'step')]+Number(value(p,'alter','0'));
        if(!Number.isInteger(midi)||midi<21||midi>108)continue;
        const id=++next;
        if(track!==trackId)continue;
        const n=ref.notes.get(id);
        const tieKey=track+'|'+line+'|'+midi;
        const marks=[...direct(note,'tie'),...direct(direct(note,'notations')[0],'tied')].map(t=>t.getAttribute('type'));
        if(n&&(n.key!==midi||String(n.line)!==line||String(ref.bundle.report.noteStructures.groups[n.group].attacks.find(a=>a.id===id)?.measure??'')!==number))
          throw Error('Расчёт и MusicXML расходятся на атаке '+id);
        const owner=n?id:marks.includes('stop')?ties.get(tieKey):null;
        if(owner!=null){
          attackByEvent.set(eventId,owner);
          if(n)eventByAttack.set(id,eventId);
        }
        if(marks.includes('start')&&owner!=null)ties.set(tieKey,owner);
        else if(marks.includes('stop'))ties.delete(tieKey);
      }
    }
  }
  if(eventByAttack.size!==ref.notes.size)throw Error('MusicXML не покрывает все канонические атаки FE.');
  const partId=trackId.slice(0,trackId.lastIndexOf(':'));
  const score=editor.importXML(source,handMap,[partId]);
  // One review document contains the real score events of the selected staff.
  for(const part of score.score.parts)for(const measure of part.measures)
    measure.events=measure.events.filter(n=>n.kind!=='note'||attackByEvent.has(n.id));
  score.editor.sharedUnison=false;
  score.score.title=ref.bundle.title;
  for(const n of editor.events(score))native.set(n.id,n);
  for(const [id,eventId] of eventByAttack){
    const n=native.get(eventId);
    if(!n||n.pitch.midi!==ref.notes.get(id).key||n.hand!==hand)throw Error('Игровое поле не сопоставило атаку '+id);
  }
  return {score,eventByAttack,attackByEvent,native};
}
export function projection(ref,bridge,draft,mode,showFingers){
  const score=structuredClone(bridge.score);
  const assignments={};
  for(const part of score.score.parts)for(const measure of part.measures)for(const n of measure.events){
    if(n.kind!=='note')continue;
    const id=bridge.attackByEvent.get(n.id), original=ref.notes.get(id).finger;
    const value=mode==='expert'?draft.fingers[id]??original:original;
    n.source_fingering=showFingers?value:null;
    if(showFingers&&value!=null)assignments[n.id]=value;
  }
  return {schema:'play12-editor-document/1',id:'review-'+ref.bundle.identity,title:ref.bundle.title,mode:'source',
    source:ref.bundle.source,sourceHash:ref.bundle.sourceHash,score,manual:{},history:[],cursor:0,revision:0,
    run:{version:'FE v3.0 snapshot',assignments},updatedAt:new Date().toISOString()};
}
