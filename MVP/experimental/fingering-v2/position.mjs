import {assessPose} from './model.mjs';

export function uniqueMapping(contacts) {
  return contacts.filter((c,i,all)=>all.findIndex(x=>x.key===c.key&&x.finger===c.finger)===i);
}

export function positionFit(hand,shape,profile) {
  const assessment=assessPose(hand,shape,profile);
  if (assessment.reason) return {status:'REQUIRES_CHANGE',reason:assessment.reason==='ACTIVE_CONTACT_CONFLICT'?'POSITION_REMAP':assessment.reason,softStretch:0};
  let softStretch=0;
  for (let i=0;i<shape.length;i++) for (let j=i+1;j<shape.length;j++) {
    const low=shape[i].key<shape[j].key?shape[i]:shape[j];
    const high=low===shape[i]?shape[j]:shape[i];
    const pair=[low.finger,high.finger].sort((a,b)=>a-b).join('');
    if ((high.finger-low.finger)*(hand==='L'?-1:1)<0)
      return {status:'REQUIRES_CHANGE',reason:'ORDER_CHANGE',softStretch};
    // Existing author white-key MaxComf. Here it is a soft preparation proxy,
    // never a hard threshold for mixed keys or for the mirrored left hand.
    const comfort=profile?.measured?.[pair]?.[4];
    if (comfort!=null) softStretch+=Math.max(0,high.key-low.key-comfort);
  }
  return {status:assessment.unknown?'UNKNOWN':'COMPATIBLE',softStretch,
    discomfort:assessment.discomfort};
}

export function preparation(hand,shape,target,profile) {
  if (!target) return {status:'NO_TARGET',cost:0};
  const fit=positionFit(hand,uniqueMapping([...shape,...target.pose]),profile);
  const remapped=target.pose.filter(n=>shape.some(c=>
    c.finger===n.finger&&c.key!==n.key || c.key===n.key&&c.finger!==n.finger)).length;
  return {status:fit.status,reason:fit.reason,structureId:target.id,remapped,
    cost:remapped+(fit.reason==='ORDER_CHANGE'?1:0)};
}
