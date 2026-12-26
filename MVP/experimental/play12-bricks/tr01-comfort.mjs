const colors=['красная','оранжевая','жёлтая','зелёная','синяя','фиолетовая','розовая'];
const mod=(n,d)=>(n%d+d)%d;
export function tr01Key(midi){
  return {midi,symbol:'0123456789XY'[mod(midi-21,12)],color:colors[mod(Math.floor((midi-21)/12),colors.length)]};
}
const range=values=>[Math.min(...values),Math.max(...values)];
const direction=delta=>delta>0?'RIGHT':delta<0?'LEFT':'SAME';

export function describeTR01({from,to,centers,leftWitness,rightWitness,holds,neighbors,release,hand}){
  const shift=centers[1]-centers[0],distance=to.pitch-from.pitch;
  const postures=leftWitness.flatMap(a=>rightWitness.map(b=>({
    from:a,to:b,handShift:b-a,configurationChange:(to.pitch-b)-(from.pitch-a)
  })));
  const directional=postures.filter(p=>Math.sign(p.handShift)===Math.sign(shift));
  const movements=directional.length?directional:postures;
  return {from:{id:from.id,...tr01Key(from.pitch),finger:from.finger},to:{id:to.id,...tr01Key(to.pitch),finger:to.finger},
    direction:direction(shift),keyDirection:direction(distance),distance:Math.abs(distance),centers,nominalCenterShift:shift,
    holds,release,neighbors,hand,comfort:'UNVERIFIED',
    evidence:['NO_MEASURED_TRANSFER_TIME_OR_TRAJECTORY',...(!postures.length?['NO_COMPARABLE_ENDPOINT_WITNESSES']:[]),
      ...(!directional.length&&postures.length?['DIRECTION_UNRESOLVED_FROM_ENDPOINTS']:[]),
      ...(holds.length?['CONTINUING_CONTACT_REQUIRES_TRAJECTORY_EVIDENCE']:[])],
    handMovement:movements.length?range(movements.map(m=>m.handShift)):null,
    configurationChange:movements.length?range(movements.map(m=>m.configurationChange)):null,
    postures:movements,comparable:directional.length>0&&holds.length===0&&release.notatedGap>=-1e-8};
}

function magnitudes(row){
  return [range(row.postures.map(p=>Math.abs(p.handShift))),
    range(row.postures.map(p=>Math.abs(p.configurationChange)))];
}
const ranks={SAME_KEY:0,ALIGNED:0,REUSE_OTHER_KEY:1,AGAINST_DIRECTION:1};

// Reject neither a long transfer nor an uncertain one. Compare only
// equivalent notated contexts and require non-overlapping geometric evidence.
export function compareTR01(a,b){
  if(!a?.comparable||!b?.comparable)return null;
  const left=magnitudes(a),right=magnitudes(b);
  const directionEvidence=a.neighbors.map((n,i)=>{
    const m=b.neighbors[i];
    return n?.id===m?.id&&n?.finger===m?.finger&&n?.coordination in ranks&&m?.coordination in ranks
      ?[ranks[n.coordination],ranks[m.coordination]]:[0,0];
  });
  const dominates=(rows,other,reverse)=>{
    let better=false;
    for(const [i,[low,high]] of rows.entries()){
      const [min,max]=other[i];
      if(low===min&&high===max)continue;
      if(high>min)return false;
      better ||= high<min;
    }
    for(const pair of directionEvidence){
      const [x,y]=reverse?pair.slice().reverse():pair;
      if(x>y)return false;
      better ||= x<y;
    }
    return better;
  };
  if(dominates(left,right,false))return -1;
  if(dominates(right,left,true))return 1;
  return JSON.stringify(left)===JSON.stringify(right)&&directionEvidence.every(([a,b])=>a===b)?0:null;
}
