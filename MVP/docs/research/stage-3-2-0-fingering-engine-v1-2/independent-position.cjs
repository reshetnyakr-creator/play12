'use strict';

// Enumerate ordered integer points. Integer limits admit an integer witness.
// This module has no dependency on the engine, its ranker or its pose solver.
function orderedPose(bindings, hand, limits) {
  if(!bindings.length)return null;
  const sign=hand==='L'?-1:1;
  const fixed=new Map();
  for(const {finger,key} of bindings){
    const x=sign*key;
    if(fixed.has(finger)&&fixed.get(finger)!==x)return null;
    fixed.set(finger,x);
  }
  const values=[...fixed.values()], width=limits['1-5'];
  const low=Math.max(...values)-width, high=Math.min(...values)+width;
  const pose=[];
  function visit(finger){
    if(finger===6)return pose.map(x=>sign*x);
    const first=Math.max(low,pose.at(-1)??low,...pose.map((x,i)=>x));
    const last=Math.min(high,...pose.map((x,i)=>x+limits[(i+1)+'-'+finger]));
    const start=fixed.has(finger)?fixed.get(finger):first;
    const end=fixed.has(finger)?start:last;
    if(start<first||end>last)return null;
    for(let x=start;x<=end;x++){
      pose.push(x);
      const found=visit(finger+1);
      if(found)return found;
      pose.pop();
    }
    return null;
  }
  return visit(1);
}

function inspectLayers(layers, hand, limits){
  let bindings=[];
  return layers.map(({active,breakBefore})=>{
    if(breakBefore)bindings=[];
    const prior=bindings;
    const combined=[...new Map([...prior,...active].map(c=>[c.finger+':'+c.key,c])).values()];
    const previousPositionWitness=orderedPose(combined,hand,limits);
    const newPositionWitness=previousPositionWitness??orderedPose(active,hand,limits);
    const transfer=prior.length>0&&!previousPositionWitness;
    bindings=previousPositionWitness?combined:newPositionWitness?active:[];
    return {transfer,previousPositionWitness,newPositionWitness};
  });
}
module.exports={orderedPose,inspectLayers};
