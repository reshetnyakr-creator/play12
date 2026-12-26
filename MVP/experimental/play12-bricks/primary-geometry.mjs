const controlRightNeutral = Symbol('Play12 §6, 26.12.2026');
const neutralGreenFingers = [2,3,4];

// Opt in only at the trusted built-in control profile entry point.
export function controlRightSequentialAccess(profile) {
  if(profile.hand!=='right')throw Error('Control measurement belongs to the right hand');
  return {...profile,[controlRightNeutral]:true};
}

function hasNeutralAccess(profile,hand,offset,finger) {
  return hand==='R'&&profile[controlRightNeutral]===true&&offset===0&&
    neutralGreenFingers.includes(finger);
}

export function sequentialFrameDisplay(profile,rows) {
  if(!hasNeutralAccess(profile,'R',0,3))return rows;
  return rows.map(row=>row.n===0?{...row,g:[...neutralGreenFingers]}:row);
}

// The stage-1 profile contract and the same three fixed center offsets.
export function makePrimaryGeometry(profile,hand) {
  const sign=hand==='L'?-1:1;
  const offsets=[-1,0,1];
  const span=(a,b,d,green)=>{const q=profile.pairs[String(a)+b];return q&&d>=q[green?1:0]&&d<=q[green?2:3];};
  const relative=(center,key)=>sign*(key-center);
  const inZone=(key,green)=>{const range=green?profile.green:profile.yellow;return key>=range[0]&&key<=range[1];};
  const reachAt=(n,f,c,green)=>inZone(n,green)&&(f===3?n===c:
    f<3?span(f,3,c-n,green):span(3,f,n-c,green));
  const reach=(center,key,finger)=>{
    if(center==null)return null;
    const n=relative(center,key);
    if(!inZone(n,false))return null;
    if(hasNeutralAccess(profile,hand,n,finger))return 'GREEN';
    return offsets.some(d=>reachAt(n,finger,d,true))?'GREEN':
      offsets.some(d=>reachAt(n,finger,d,false)) || profile.measured?.some(m=>m.anchor===center&&m.notes.some((note,i)=>note===n&&m.fingers[i]===finger))?'YELLOW':null;
  };
  function pose(center,pairs) {
    const contacts=pairs.map(({key,finger})=>({key,finger,offset:relative(center,key)})).sort((a,b)=>a.offset-b.offset);
    if(contacts.some(c=>!inZone(c.offset,false)))return {ok:false,reasons:[{code:'KEY_OUTSIDE_FRAME',
      center,contacts,allowedOuter:profile.yellow}]};
    const measured=profile.measured?.find(m=>m.anchor===center&&m.notes.length===contacts.length&&contacts.every(
      (c,i)=>c.offset===m.notes[i]&&c.finger===m.fingers[i]));
    if(measured)return {ok:true,zone:measured.zone.toUpperCase(),evidence:'MEASURED_CONFIGURATION'};
    // The evidence is for an isolated sequential contact. A real second
    // contact (simultaneous attack or hold) uses the unchanged joint model.
    if(contacts.length===1&&hasNeutralAccess(profile,hand,contacts[0].offset,contacts[0].finger))
      return {ok:true,zone:'GREEN',evidence:'CONTROL_RIGHT_SEQUENTIAL_NEUTRAL_§6'};
    const reasons=[];
    for(const [i,a] of contacts.entries())for(const b of contacts.slice(i+1)){
      const actual=b.offset-a.offset;
      const limits=profile.pairs[String(a.finger)+b.finger];
      if(!limits)reasons.push({code:'SIMULTANEOUS_FINGER_ORDER',keys:[a.key,b.key],fingers:[a.finger,b.finger]});
      else if(!span(a.finger,b.finger,actual,false))reasons.push({code:'PRACTICAL_PAIR_SPAN',keys:[a.key,b.key],
        fingers:[a.finger,b.finger],actual,allowed:[limits[0],limits[3]]});
    }
    if(reasons.length)return {ok:false,reasons};
    const checks=offsets.map(anchor=>({anchor,inaccessible:contacts.filter(c=>!reachAt(c.offset,c.finger,anchor,false))}));
    if(checks.every(x=>x.inaccessible.length))return {ok:false,reasons:[{code:'NO_SHARED_CENTER_OFFSET',center,checks}]};
    const green=offsets.some(anchor=>contacts.every(c=>reachAt(c.offset,c.finger,anchor,true))&&
      contacts.every((a,i)=>contacts.slice(i+1).every(b=>span(a.finger,b.finger,b.offset-a.offset,true))));
    return {ok:true,zone:green?'GREEN':'YELLOW',evidence:'PROFILE_MODEL'};
  }
  const describeReach=(center,key,finger)=>({center,key,finger,relativeKey:center==null?null:relative(center,key),
    allowedOuter:profile.yellow,allowedGreen:profile.green,centerOffsets:offsets,
    finger3Pair:finger===3?null:profile.pairs[finger<3?finger+'3':'3'+finger],
    sequentialEvidence:hasNeutralAccess(profile,hand,center==null?null:relative(center,key),finger)
      ?'CONTROL_RIGHT_SEQUENTIAL_NEUTRAL_§6':null});
  return {reach,pose,describeReach};
}
