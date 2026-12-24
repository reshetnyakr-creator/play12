import {layersFor,structuresFor} from '../fingering-v2/structures.mjs';
import {lookupChord} from '../fingering-v2/libraries.mjs';
import {assessPose,white} from '../fingering-v2/model.mjs';

const layerKey=notes=>String(notes[0].start);
const continuous=(a,b)=>a.end.cmp(b.start)===0&&a.start.cmp(b.start)<0;
const pitchSet=notes=>[...new Set(notes.map(n=>n.key))].sort((a,b)=>a-b);
const lex=(a,b)=>a.reduce((order,v,i)=>order||v-b[i],0);

function streams(layers) {
  const voices=new Map();
  for(const layer of layers) {
    const present=new Map();
    for(const note of layer) {
      const id=JSON.stringify([note.part,note.voice]);
      if(!present.has(id))present.set(id,[]);
      present.get(id).push(note);
    }
    for(const [id,notes] of present) {
      if(!voices.has(id))voices.set(id,[]);
      voices.get(id).push(layer.length>1?[null]:notes);
    }
  }
  const sections=[];
  for(const voice of voices.values()) {
    let section=[];
    for(const note of voice.flat()) {
      if(section.length&&(!note||!continuous(section.at(-1),note))) {
        sections.push(section);
        section=[];
      }
      if(note)section.push(note);
    }
    if(section.length)sections.push(section);
  }
  return sections;
}

function brick(type,notes,templates=[]) {
  const start=notes[0].start;
  return {id:type+':'+notes[0].id+':'+notes.at(-1).id,type,notes,
    attackIds:notes.map(n=>n.id),pitches:pitchSet(notes),templates,
    signature:JSON.stringify([type,notes.map(n=>[n.key,String(n.start.sub(start)),String(n.end.sub(n.start)),n.part,n.voice])])};
}

function chordTemplates(notes,keys) {
  return lookupChord(notes[0].hand,keys).map((row,i)=>({rank:row.rank??i,
    id:row.provenance.rowId+'#'+i,provenance:row.provenance,
    fingers:notes.map(n=>row.fingers[keys.indexOf(n.key)])}));
}

function mainBricks(line,arpStarts) {
  const starts=line.map(()=>[]);
  for(let i=0;i<line.length;i++) {
    let distinct=new Set(), turns=0, lastDirection=0, changes=0, allSteps=true;
    let broken=true, repeated=true, alternating=true;
    for(let j=i;j<line.length;j++) {
      const key=line[j].key;
      distinct.add(key);
      if(j>i) {
        const delta=key-line[j-1].key;
        if(delta) {
          changes++;
          repeated=false;
          turns+=Number(lastDirection!==0&&Math.sign(delta)!==lastDirection);
          lastDirection=Math.sign(delta);
          allSteps&&=Math.abs(delta)<=2&&turns<=1;
        }
      }
      alternating&&=distinct.size<=2;
      broken&&=distinct.size<=4;
      if(j===i)continue;
      if(!repeated&&!alternating&&!allSteps&&!broken)break;
      const notes=line.slice(i,j+1);
      if(repeated)starts[i].push(brick('MS01',notes));
      if(allSteps&&distinct.size>=3&&(!turns||changes>=3))
        starts[i].push(brick(turns?'MS04':lastDirection>0?'MS02':'MS03',notes));
      if(alternating&&changes>=3)starts[i].push(brick('MS08',notes));
      if(broken&&distinct.size>=3) {
        const templates=chordTemplates(notes,[...distinct].sort((a,b)=>a-b));
        if(templates.length)starts[i].push(brick('MS06',notes,templates));
      }
    }
    for(const a of arpStarts.get(line[i].id)??[]) {
      const notes=line.slice(i,i+a.ids.length);
      if(notes.length!==a.ids.length||!notes.every((n,k)=>n.id===a.ids[k]))continue;
      const keys=pitchSet(notes);
      if(keys.at(-1)-keys[0]<12||notes.length<4)continue;
      const templates=a.candidates.filter(c=>!c.offset&&c.fingers.length===notes.length)
        .map(c=>({...c,id:c.variant}));
      starts[i].push({...brick('MS07',notes,templates),certainty:keys.at(-1)-keys[0]===12?'BORDERLINE':'SUPPORTED'});
    }
  }
  return starts;
}

function residual(line) {
  if(!line.length)return [];
  if(line.length===1)return [brick('MS18',line)];
  const best=Array(line.length+1).fill(null);
  best[line.length]={cost:[0,0],items:[]};
  for(let i=line.length-1;i>=0;i--) {
    let jumps=true, hasJump=false;
    for(let j=i;j<line.length;j++) {
      if(j>i) {
        const delta=Math.abs(line[j].key-line[j-1].key);
        jumps&&=!delta||delta>=3;
        hasJump||=delta>=3;
      }
      // MS11 can absorb the full continuous remainder or stop before a
      // distinct MS10. A lone tail cannot defeat a complete mixed brick.
      const type=j===i?'MS18':jumps&&hasJump?'MS10':j===line.length-1?'MS11':null;
      if(!type)continue;
      const next=best[j+1];
      const cost=[next.cost[0]+Number(type==='MS18'),next.cost[1]+j-i+1-Number(type==='MS10')*(j-i+1)];
      if(!best[i]||lex(cost,best[i].cost)<0)best[i]={cost,items:[[type,i,j+1],...next.items]};
    }
  }
  return best[0].items.map(([type,start,end])=>brick(type,line.slice(start,end)));
}

function positionCandidate(layers,start,end,hand,id,chord) {
  const notes=layers.slice(start,end).flat();
  const pitches=pitchSet(notes),lo=pitches[0],hi=pitches.at(-1);
  const heat=Object.create(null);
  for(const n of notes)heat[n.key]=(heat[n.key]??0)+1;
  const anchors=[];
  for(let a=hi-9;a<=lo+3;a++) {
    const relaxed=pitches.every(k=>k>=a&&k<=a+7);
    const moderate=pitches.every(k=>k>=a-1&&k<=a+9);
    const zone=relaxed?'SUPERCOMFORT':moderate?'MODERATE':'MAXIMUM';
    const middle=Object.entries(heat).reduce((s,[k,n])=>s+(k>a&&k<a+7?n:0),0);
    anchors.push({a,zone,middle});
  }
  const order=['SUPERCOMFORT','MODERATE','MAXIMUM'];
  anchors.sort((a,b)=>order.indexOf(a.zone)-order.indexOf(b.zone)||b.middle-a.middle||a.a-b.a);
  return {id,hand,startLayer:start,endLayer:end-1,startQ:layerKey(layers[start]),endQ:layerKey(layers[end-1]),
    attackIds:notes.map(n=>n.id),pitches,heat,anchor:anchors[0]?.a??null,anchorAlternatives:anchors,
    envelope:anchors[0]?.zone??'OUTSIDE_TRIAL_RANGE',
    status:hand==='R'&&pitches.every(white)&&anchors.length?'EXPERIMENTAL':'UNKNOWN',
    basis:chord?'CHORD_FORM':start===0?'INITIAL':'GEOMETRIC_RANGE_OR_FORM',
    modifications:'HAND_PROFILE_AND_DFR_REQUIRED'};
}

function buildPositions(layers,owners,hand,conservative) {
  const byId=new Map(),positions=[];
  const chordAt=notes=>{
    const owner=owners.get(notes[0].id);
    return owner&&['MS05','MS06'].includes(owner.type)?owner.pitches.join(','):null;
  };
  let i=0;
  while(i<layers.length) {
    const chord=chordAt(layers[i]);
    let j=i+1,min=Math.min(...layers[i].map(n=>n.key)),max=Math.max(...layers[i].map(n=>n.key));
    while(j<layers.length) {
      const next=chordAt(layers[j]);
      const low=Math.min(min,...layers[j].map(n=>n.key)),high=Math.max(max,...layers[j].map(n=>n.key));
      if(next&&next!==chord||high-low>(conservative?7:12))break;
      min=low;
      max=high;
      j++;
    }
    const position=positionCandidate(layers,i,j,hand,'PM:'+hand+':'+i,chord);
    positions.push(position);
    for(const id of position.attackIds)byId.set(id,position);
    i=j;
  }
  return {byId,positions};
}

function ownerMap(bricks) {
  const owners=new Map();
  for(const b of bricks)for(const n of b.notes) {
    if(owners.has(n.id))throw Error('Duplicate brick ownership '+n.id);
    owners.set(n.id,b);
  }
  return owners;
}

function chooseMain(line,starts,basePM,frequency,bias,profile) {
  const best=Array(line.length+1);
  best[line.length]={cost:[0,0,0,0],brick:null,next:null};
  for(let i=line.length-1;i>=0;i--) {
    const options=[null,...starts[i]];
    for(const b of options) {
      const count=b?.notes.length??1;
      const pm=b?new Set(b.attackIds.map(id=>basePM.byId.get(id)?.id)).size:0;
      const repeat=b&&(frequency.get(b.signature)??0)>1?count:0;
      const staticTest=b?.type==='MS06'&&b.templates.some(t=>{
        const unique=new Map(b.notes.map((n,k)=>[n.key,{...n,finger:t.fingers[k]}]));
        const pose=assessPose(b.notes[0].hand,[...unique.values()],profile);
        return !pose.reason&&!pose.unknown&&!pose.discomfort;
      });
      const cost=[b?-count:0,bias==='position'?pm:Number(!staticTest&&Boolean(b)), -repeat,b?1:0];
      if(bias==='repeat')cost.splice(1,2,-repeat,pm);
      if(bias==='library')cost.splice(0,2,b?.templates.length?-count:0,b?-count:0);
      const next=best[i+count];
      const total=next.cost.map((n,k)=>n+cost[k]);
      if(!best[i]||lex(total,best[i].cost)<0)best[i]={cost:total,brick:b,next};
    }
  }
  const out=[];
  let pending=[],i=0;
  for(let state=best[0];state?.next;state=state.next) {
    if(state.brick) {
      out.push(...residual(pending),state.brick);
      pending=[];
      i+=state.brick.notes.length;
    } else pending.push(line[i++]);
  }
  return [...out,...residual(pending)];
}

export function buildMaps(contacts,profile,options={}) {
  const layers=layersFor(contacts);
  if(!layers.length)return {layers,maps:[],candidateCount:0};
  const hand=contacts[0].hand;
  const simultaneous=layers.filter(l=>l.length>1).map(l=>{
    const keys=pitchSet(l);
    return brick(keys.length>=3?'MS05':keys[1]-keys[0]===12?'MS14':'MS13',l,chordTemplates(l,keys));
  });
  const arps=new Map();
  for(const a of structuresFor(layers).arps.filter(a=>a.continuous)) {
    if(!arps.has(a.ids[0]))arps.set(a.ids[0],[]);
    arps.get(a.ids[0]).push(a);
  }
  const lines=streams(layers);
  const starts=lines.map(line=>mainBricks(line,arps));
  const frequency=new Map();
  for(const b of starts.flat(2))frequency.set(b.signature,(frequency.get(b.signature)??0)+1);
  const preliminary=buildPositions(layers,ownerMap(simultaneous),hand,false);
  const maps=[];
  const strategies=options.joint===false?[['neutral',false]]:[['position',false],['repeat',false],['position',true],['library',false]];
  for(const [bias,conservative] of strategies) {
    const bricks=[...simultaneous,...lines.flatMap((line,i)=>chooseMain(line,starts[i],preliminary,frequency,bias,profile))]
      .sort((a,b)=>a.notes[0].start.cmp(b.notes[0].start)||a.id.localeCompare(b.id));
    const owners=ownerMap(bricks);
    if(owners.size!==contacts.length)throw Error('Incomplete brick ownership');
    const pm=buildPositions(layers,owners,hand,conservative);
    const signature=bricks.map(b=>b.id).join('|')+';'+pm.positions.map(p=>p.attackIds[0]).join('|');
    if(!maps.some(m=>m.signature===signature))maps.push({id:hand+':map:'+maps.length,bias,signature,bricks,owners,pm});
  }
  let globalBasis=null,recognized=null;
  if(options.positionAnalysis) {
    const byId=new Map(options.positionAnalysis.primary.flatMap(segment=>
      segment.attackIds.map(id=>[id,{id:segment.positionId}])));
    const bricks=[...simultaneous,...lines.flatMap((line,i)=>
      chooseMain(line,starts[i],{byId},frequency,'position',profile))]
      .sort((a,b)=>a.notes[0].start.cmp(b.notes[0].start)||a.id.localeCompare(b.id));
    const owners=ownerMap(bricks);
    if(owners.size!==contacts.length)throw Error('Incomplete integrated brick ownership');
    globalBasis={id:hand+':ms:global',bias:'global-position-informed',bricks,owners};
    recognized=[...simultaneous,...starts.flat(2)].map(({notes,signature,templates,...candidate})=>({
      ...candidate,libraryCandidateIds:templates.map(t=>t.id)
    }));
  }
  return {layers,maps,globalBasis,recognized,candidateCount:starts.flat(2).length+simultaneous.length};
}

export const publicMap=map=>({id:map.id,strategy:map.bias,positions:map.pm.positions,
  bricks:map.bricks.map(({notes,signature,templates,...b})=>({...b,libraryCandidates:templates})),
  ownership:Object.fromEntries([...map.owners].map(([id,b])=>[id,{brickId:b.id,positionId:map.pm.byId.get(id).id}]))});
