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
    finger3Pair:finger===3?null:profile.pairs[finger<3?finger+'3':'3'+finger]});
  return {reach,pose,describeReach};
}
