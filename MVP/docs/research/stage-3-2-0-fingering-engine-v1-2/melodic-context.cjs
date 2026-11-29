'use strict';

const {Q}=require('../../../editor/core');

const diatonic=[2,2,1,2,2,2,1];
const followsScale=steps=>diatonic.some((_,offset)=>
  steps.every((step,i)=>step===diatonic[(i+offset)%diatonic.length]));
const triads=new Set(['0,3,6','0,3,7','0,4,7','0,4,8']);
const pc=key=>((key%12)+12)%12;
const link=(from,to)=>JSON.stringify([from.id,to.id]);

function classifyMelodicEdges(layers,events){
  const melodic=new Map();
  let line=[], direction=0, stepwise=null;
  function flush(){
    if(line.length>=3){
      const steps=line.slice(1).map((note,i)=>Math.abs(note.key-line[i].key));
      const scale=steps.length>=3&&(followsScale(steps)||followsScale(steps.slice().reverse()));
      const pitches=[...new Set(line.map(note=>pc(note.key)))];
      const arpeggio=pitches.length===3&&steps.every(step=>step>=3&&step<12)&&pitches.some(root=>
        triads.has(pitches.map(pitch=>pc(pitch-root)).sort((a,b)=>a-b).join(',')));
      if(scale||arpeggio)for(let i=1;i<line.length;i++)
        melodic.set(link(line[i-1],line[i]),scale?'scale':'arpeggio');
    }
    line=[];
    direction=0;
    stepwise=null;
  }
  for(const layer of layers){
    const note=layer.length===1?layer[0]:null;
    const event=note?.ids.length===1?events[note.ids[0]]:null;
    if(event?.voice==null){flush();continue;}
    const previous=line.at(-1);
    if(previous){
      const prior=events[previous.ids[0]];
      const distance=note.key-previous.key;
      const delta=Math.sign(distance);
      const step=Math.abs(distance)<=2;
      const joined=new Q(previous.end).cmp(note.start)===0&&event.voice===prior.voice&&
        event.staff===prior.staff&&event.hand===prior.hand;
      if(!joined||!delta){flush();}
      else if(direction&&(delta!==direction||step!==stepwise)){
        flush();
        line.push(previous);
      }
      if(joined&&delta){direction=delta;stepwise=step;}
    }
    line.push(note);
  }
  flush();
  return melodic;
}

module.exports={classifyMelodicEdges,link};
