import {structuresFor} from '../fingering-v2/structures.mjs';

export const classes = ['MS01','MS02','MS03','MS04','MS05','MS06','MS07','MS08','MS09','MS10','MS11','MS13','MS14','MS18'];

const signsOf=notes=>notes.slice(1).map((n,i)=>Math.sign(n.key-notes[i].key)).filter(Boolean);

export function recognize(layers,scaleTemplates=[]) {
  const structures=structuresFor(layers);
  const candidates=[], lines=new Map(), notes=new Map();
  const add=(classId,events,detail={})=>candidates.push({
    id:classId+':'+events[0].id+':'+events.at(-1).id,classId,attackRefs:events.map(n=>n.id),...detail
  });
  for (const layer of layers) {
    const keys=new Set(layer.map(n=>n.key));
    if (keys.size>=2) add(keys.size>=3?'MS05':Math.abs(layer[0].key-layer[1].key)===12?'MS14':'MS13',layer);
    for(const n of layer) {
      notes.set(n.id,n);
      const key=JSON.stringify([n.part,n.voice]);
      if(!lines.has(key))lines.set(key,[]);
      lines.get(key).push(n);
    }
  }
  for(const s of structures.broken)add('MS06',s.ids.map(id=>notes.get(id)),{structureRef:s.id});
  for(const s of structures.arps) {
    if (!s.continuous) continue;
    const events=s.ids.map(id=>notes.get(id));
    const distinct=events.filter((n,i)=>i===0||n.key!==events[i-1].key);
    const certainty=distinct.length>=5&&Math.abs(distinct.at(-1).key-distinct[0].key)>12?'SUPPORTED':'BORDERLINE';
    add('MS07',events,{structureRef:s.id,certainty});
  }
  const covered = new Set(candidates.flatMap(c=>c.attackRefs));
  for(const line of lines.values()) {
    let chunks=[], current=[];
    for(const n of line) {
      const prev=current.at(-1);
      if(prev&&(prev.start.cmp(n.start)===0||prev.end.cmp(n.start)!==0)){chunks.push(current);current=[];}
      current.push(n);
    }
    if(current.length)chunks.push(current);
    for(const events of chunks) {
      const firstAdded=candidates.length;
      for(let i=0;i<events.length;) {
        let j=i+1;
        while(events[j]?.key===events[i].key)j++;
        if(j-i>=2)add('MS01',events.slice(i,j));
        i=j;
      }
      const sign = i=>Math.sign(events[i].key-events[i-1].key);
      const span = i=>Math.abs(events[i].key-events[i-1].key);
      for(const steps of [true,false]) {
        for(let i=0;i<events.length-1;) {
          let j=i+1, previous=0, turns=0;
          while(j<events.length) {
            const distance=span(j),direction=sign(j);
            if(distance&&(steps ? distance>2 : distance<3))break;
            if(steps && direction&&previous&&direction!==previous)turns++;
            if(turns>1)break;
            if(direction)previous=direction;
            j++;
          }
          const segment=events.slice(i,j);
          const size=new Set(segment.map(n=>n.key)).size;
          const coveredBySpecial=candidates.some(c=>c.id!==undefined&&c.classId!=='MS10'&&
            c.attackRefs[0]===segment[0].id&&c.attackRefs.at(-1)===segment.at(-1).id);
          if(steps&&size>=3&&turns===0) add(previous>0?'MS02':'MS03',segment);
          if(steps&&size>=3&&turns===1&&segment.length>=4) {
            add('MS04',segment);
            const firstDirection=signsOf(segment)[0];
            const turn=segment.findIndex((n,k)=>k>0&&n.key!==segment[k-1].key&&Math.sign(n.key-segment[k-1].key)!==firstDirection);
            for(const side of [segment.slice(0,turn),segment.slice(turn-1)])
              if(new Set(side.map(n=>n.key)).size>=3)add(side.at(-1).key>side[0].key?'MS02':'MS03',side);
          }
          if(!steps&&size>=2&&!coveredBySpecial)add('MS10',segment,{certainty:'RESERVE'});
          i=Math.max(i+1,steps&&turns>1?j-2:j-1);
        }
      }
      for(let i=0;i+3<events.length;) {
        const first=events[i].key;
        let j=i+1,k=null,swaps=0;
        while(j<events.length){
          const key=events[j].key;
          if(key!==first){k??=key;if(key!==k)break;}
          if(key!==events[j-1].key)swaps++;
          j++;
        }
        if(swaps>=3)add('MS08',events.slice(i,j));
        i=swaps>=3?j-1:i+1;
      }
      // Initial exact-chromatic, three-attack links only.
      for(let i=0;i+5<events.length;i++) {
        const base=events.slice(i,i+3);
        if(new Set(base.map(n=>n.key)).size!==3)continue;
        const shift=events[i+3].key-base[0].key;
        if(!shift)continue;
        let j=i+3;
        while(j<events.length&&events[j].key===base[(j-i)%3].key+shift*Math.floor((j-i)/3))j++;
        const links=Math.floor((j-i)/3);
        if(links<2)continue;
        const end=links>=3?j:i+6;
        if(!candidates.some(c=>c.attackRefs[0]===events[i].id&&c.attackRefs.at(-1)===events[end-1].id))
          add('MS09',events.slice(i,end),{certainty:links>=3?'SUPPORTED':'BORDERLINE',subtype:'EXACT_CHROMATIC_3'});
      }
      const first=events[0],last=events.at(-1);
      const whole=candidates.some(c=>c.attackRefs[0]===first.id&&c.attackRefs.at(-1)===last.id);
      if(!whole&&new Set(events.map(n=>n.key)).size>=2)add('MS11',events);
      for(let i=firstAdded;i<candidates.length;i++)for(const id of candidates[i].attackRefs)covered.add(id);
      for(const n of events)if(!covered.has(n.id))add('MS18',[n]);
    }
  }
  const lookup=new Map();
  for(const candidate of candidates)lookup.set(candidate.id,candidate);
  const scales=[];
  for(const ms of lookup.values()) {
    if(!['MS02','MS03','MS04'].includes(ms.classId))continue;
    const pitches=ms.attackRefs.map(id=>notes.get(id).key);
    const matches=scaleTemplates.filter(t=>t.hand===notes.get(ms.attackRefs[0]).hand&&
      pitches.length===t.pitches?.length&&pitches.every((p,i)=>p===t.pitches[i])&&
      t.fingers?.length===pitches.length&&t.fingers.every(f=>Number.isInteger(f)&&f>=1&&f<=5));
    if(matches.length)scales.push({id:ms.id,kind:'scale',ids:ms.attackRefs,
      candidates:matches.map(t=>({rank:0,offset:0,variant:'scale:'+t.id,fingers:t.fingers,
        provenance:{rowId:t.id,source:'SUPPLIED_TEST_TEMPLATE',status:'TEST_ONLY'}}))});
  }
  return {...structures,scales,motorCandidates:[...lookup.values()]};
}
