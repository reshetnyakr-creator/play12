import {searchHand} from './search.mjs';
import {authorHand, isFinger, assessPose} from './model.mjs';

export const VERSION = '2.0.2-experimental';

export function normalize(editor, score, locks={}) {
  const sources = new Map(), rejected = new Map(), cleanLocks = Object.create(null);
  const filtered = {...score,score:{...score.score,parts:score.score.parts.map(part=>({
    ...part,measures:part.measures.map(measure=>({...measure,events:measure.events.filter(event=>{
      if (event.kind!=='note') return false;
      if (sources.has(event.id)) throw Error('Duplicate source ID '+event.id);
      if (event.id==null) throw Error('Missing source ID');
      sources.set(event.id,{event,part:part.id});
      const lock = Object.hasOwn(locks,event.id) ? locks[event.id] :
        event.sharedContactLock ?? (event.method?.fingering_source==='user' ? event.method.finger : null);
      if (lock != null) {
        if (!isFinger(lock)) rejected.set(event.id,'LOCK_CONFLICT');
        else cleanLocks[event.id]=lock;
      }
      if (!['L','R'].includes(event.hand)) rejected.set(event.id,'UNKNOWN_HAND');
      try {
        if (!Number.isInteger(event.pitch?.midi) || event.pitch.midi<0 || event.pitch.midi>127 ||
            event.editor_onset_q==null || event.duration_quarters==null ||
            new editor.Q(event.editor_onset_q).cmp(0)<0 || new editor.Q(event.duration_quarters).cmp(0)<=0) throw Error();
      } catch {
        if (!rejected.has(event.id)) rejected.set(event.id,'INVALID_INPUT');
      }
      if ((event.substitution || ['E08','substitution','finger_substitution'].includes(event.technique)) &&
          !Object.hasOwn(cleanLocks,event.id) && !rejected.has(event.id)) rejected.set(event.id,'UNSUPPORTED_TR');
      if (!event.editor_supported && !Object.hasOwn(cleanLocks,event.id) && !rejected.has(event.id))
        rejected.set(event.id,'INVALID_INPUT');
      return !rejected.has(event.id);
    })}))
  }))}};
  // Use the importer's existing tie, unison, fermata and arpeggiation contact
  // semantics. Enable manual eligibility exclusively for explicitly locked IDs.
  const projected = {...filtered, score:{...filtered.score,parts:filtered.score.parts.map(part=>({
    ...part,measures:part.measures.map(measure=>({...measure,events:measure.events.map(event=>
      Object.hasOwn(cleanLocks,event.id) ? {...event,editor_supported:true} : event)}))
  }))}};
  const {contacts,warnings} = editor.contacts(projected,{locks:cleanLocks});
  const normalized = contacts.map(contact=>{
    const ids = [...contact.ids,...(contact.sustainedIds??[])];
    const {event,part} = sources.get(contact.id);
    const fixed = [...new Set(ids.map(id=>cleanLocks[id]).filter(isFinger))];
    return {...contact,ids,part,voice:contact.unisonGroups ? null : event.voice??null,
      start:new editor.Q(contact.start),end:new editor.Q(contact.end),lock:fixed[0],lockConflict:fixed.length>1};
  });
  const blocked = new Map(normalized.filter(c=>c.lockConflict).map(c=>[c.id,'LOCK_CONFLICT']));
  for (const warning of warnings) if (warning.code==='AMBIGUOUS_TIE') blocked.set(warning.event,'INVALID_INPUT');
  resolvePhysicalKeyConflicts(normalized,blocked);
  return {normalized,sources,rejected,blocked,warnings,locks:cleanLocks};
}

// Cross-hand ownership and incompatible fixed contacts are handled before
// independent hand searches. Lock conflicts stay visible in the output.
function resolvePhysicalKeyConflicts(contacts,blocked) {
  const held = [];
  const sorted = [...contacts].sort((a,b)=>a.start.cmp(b.start) || Number(b.lock!=null)-Number(a.lock!=null)
    || a.id.localeCompare(b.id));
  for (const c of sorted) {
    for (let i=held.length-1;i>=0;i--) if (held[i].end.cmp(c.start)<=0 || blocked.has(held[i].id)) held.splice(i,1);
    if (blocked.has(c.id)) continue;
    for (const p of held) {
      const wrongKey = p.key===c.key && p.hand!==c.hand;
      const fixedFinger = p.hand===c.hand && p.lock!=null && p.lock===c.lock;
      if (!wrongKey && !fixedFinger || blocked.has(p.id)) continue;
      if (p.lock!=null && c.lock!=null) {
        blocked.set(p.id,'LOCK_CONFLICT');
        blocked.set(c.id,'LOCK_CONFLICT');
      } else if (c.lock!=null) blocked.set(p.id,'ACTIVE_CONTACT_CONFLICT');
      else blocked.set(c.id,'ACTIVE_CONTACT_CONFLICT');
    }
    if (!blocked.has(c.id)) held.push(c);
  }
}

export function validateResults(results,profile,substitutions=[]) {
  const issues=[], active=[];
  const transfers=[...substitutions];
  for (const row of results.filter(r=>r.finger!=null).sort((a,b)=>a.contact.start.cmp(b.contact.start))) {
    const {contact:c,finger} = row;
    for (let i=active.length-1;i>=0;i--) if (active[i].end.cmp(c.start)<=0) active.splice(i,1);
    for(let i=transfers.length-1;i>=0;i--) {
      const transfer=transfers[i];
      if(c.start.cmp(transfer.atQ)<0)continue;
      const held=active.find(n=>n.id===transfer.contact&&n.hand===c.hand);
      if(!held)continue;
      transfers.splice(i,1);
      if(held.finger!==transfer.from||!isFinger(transfer.to)||held.end.cmp(transfer.atQ)<=0||
          held.start.cmp(transfer.atQ)>=0||transfer.status!=='PASS'){
        issues.push({code:'INVALID_CONTACT_TRANSFER',id:held.id});
        continue;
      }
      held.finger=transfer.to;
    }
    if (!isFinger(finger) || (c.lock!=null && c.lock!==finger)) issues.push({code:'LOCK_CONFLICT',id:c.id});
    const note = {...c,finger};
    const assessment = assessPose(c.hand,[...active.filter(a=>a.hand===c.hand),note],profile);
    if (assessment.reason) issues.push({code:assessment.reason,id:c.id});
    if (active.some(a=>a.hand!==c.hand && a.key===c.key)) issues.push({code:'ACTIVE_CONTACT_CONFLICT',id:c.id});
    active.push(note);
  }
  return issues.concat(transfers.map(transfer=>({code:'INVALID_CONTACT_TRANSFER',id:transfer.contact})));
}

export function timing(editor,score) {
  const commands = (score.editor?.metricMap?.tempoMarks??[]).filter(m=>m.normalizedQPM>0);
  if (!commands.length) return undefined;
  const marks = commands.map(m=>({at:new editor.Q(m.position),bpm:m.normalizedQPM}))
    .sort((a,b)=>a.at.cmp(b.at));
  return (from,to)=>{
    if (from.cmp(to)>0) return undefined;
    const applicable = marks.filter(m=>m.at.cmp(from)<=0);
    if (!applicable.length) return undefined;
    let bpm=applicable.at(-1).bpm, elapsed=0, cursor=from;
    for (const mark of marks) {
      if (mark.at.cmp(from)<=0) continue;
      if (mark.at.cmp(to)>=0) break;
      elapsed+=Number(mark.at.sub(cursor))*60/bpm;
      bpm=mark.bpm;
      cursor=mark.at;
    }
    return elapsed+Number(to.sub(cursor))*60/bpm;
  };
}

export function calculateExperimental(editor,score,locks={},options={}) {
  const start = performance.now();
  const handProfile = options.handProfile ?? authorHand;
  const mode = options.mode ?? 'experimental';
  if (!['experimental','strict'].includes(mode)) throw Error('Invalid mode');
  const input = normalize(editor,score,locks);
  const hands = Object.fromEntries(['L','R'].map(hand=>[hand,(options.searchHand??searchHand)(
    input.normalized.filter(c=>c.hand===hand),input.blocked,
    {secondsBetween:timing(editor,score),...options,handProfile,mode}
  )]));
  const results = [...hands.L.results,...hands.R.results];
  const conflicts = validateResults(results,handProfile,[...hands.L.substitutions??[],...hands.R.substitutions??[]]);
  if (conflicts.length) throw Error('Experimental assignment validation failed: '+JSON.stringify(conflicts));
  const assignments = Object.fromEntries([...input.sources.keys()].map(id=>[id,null]));
  const details = Object.fromEntries([...input.sources.keys()].map(id=>[id,{
    reasonCode:input.rejected.get(id)??'INVALID_INPUT',finger:null
  }]));
  const contactAssignments = Object.create(null);
  for (const {contact,finger,reasonCode,groupId,evidence,confidence} of results) {
    contactAssignments[contact.id]=finger;
    for (const id of contact.ids) {
      // The manual overlay belongs to the editor. An inconsistent lock is
      // reported as a failed automatic assignment and remains in doc.manual.
      assignments[id]=finger;
      details[id]={finger,reasonCode,groupId,candidateId:evidence?.variant??evidence?.provenance?.rowId??(finger==null?null:'calculated:'+finger),
        structureId:evidence?.structureId,confidence,evidence};
    }
  }
  const assigned=Object.values(assignments).filter(isFinger).length, total=input.sources.size;
  const contacts = input.normalized.map(({start,end,lockConflict,...c})=>({...c,start:String(start),end:String(end)}));
  const diagnostics = Object.fromEntries(Object.entries(hands).map(([hand,{results,...data}])=>[hand,data]));
  const search_status = Object.values(hands).some(h=>h.search.truncatedAt!=null) ? 'budget_exhausted' :
    assigned===total ? 'complete' : 'partial';
  return {version:VERSION,profile:{id:'experimental-v2',version:VERSION,mode},
    assigned,total,coverage:total?assigned/total:1,assignments,details,contacts,contactAssignments,diagnostics,
    warnings:input.warnings,validation:{conflicts,warnings:[],physical:'unknown'},search_status,
    unassignedReasons:Object.fromEntries(Object.entries(details).filter(([,d])=>d.finger==null).map(([id,d])=>[id,d.reasonCode])),
    elapsed_ms:performance.now()-start};
}
