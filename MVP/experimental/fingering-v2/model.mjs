import {pitchClass} from './libraries.mjs';

export const isFinger = finger => Number.isInteger(finger) && finger >= 1 && finger <= 5;
export const white = key => [0,2,4,5,7,9,11].includes(pitchClass(key));
const measured = {
  12:[2,2,2,7,9,11],13:[2,2,5,7,11,12],14:[2,2,7,11,14,14],15:[2,5,7,11,12,14],
  23:[2,2,2,4,4,5],24:[2,4,4,4,5,7],25:[4,5,7,9,9,9],34:[2,2,2,4,4,5],
  35:[2,4,4,5,7,7],45:[2,2,2,2,2,4]
};
export const authorHand = Object.freeze({lengthMm:215, palmWidthMm:110,
  fingerLengthsMm:[77,85,93,85,69], measured, assessPair:({hand,low,high})=>{
    if (hand !== 'R' || !white(low.key) || !white(high.key) || low.finger >= high.finger) return 'UNKNOWN';
    const bounds = measured[String(low.finger)+high.finger];
    const distance = high.key-low.key;
    // The survey sampled white-key landmarks. Out-of-sample exclusions require
    // individual confirmation through a calibrated assessPair callback.
    if (!bounds.includes(distance) || (distance === bounds[0] && ['15','25'].includes(String(low.finger)+high.finger))) return 'UNKNOWN';
    return distance >= bounds[1] && distance <= bounds[4] ? 'COMFORTABLE' : 'PRACTICAL';
  }
});

export function assessPose(hand, contacts, profile) {
  let unknown = 0, discomfort = 0;
  if (new Set(contacts.map(c=>c.finger)).size !== contacts.length ||
      new Set(contacts.map(c=>c.key)).size !== contacts.length) return {reason:'ACTIVE_CONTACT_CONFLICT'};
  for (let i=0;i<contacts.length;i++) for (let j=i+1;j<contacts.length;j++) {
    const [low,high] = contacts[i].key < contacts[j].key ? [contacts[i],contacts[j]] : [contacts[j],contacts[i]];
    const evidence = profile?.assessPair?.({hand,low,high});
    if (evidence === 'FORBIDDEN') return {reason:'HAND_LIMIT'};
    if (evidence === 'PRACTICAL') discomfort++;
    if (!['NATURAL','COMFORTABLE','PRACTICAL','PASS'].includes(evidence)) unknown++;
  }
  if (contacts.length > 2) {
    const evidence = profile?.assessPose?.({hand,contacts});
    if (evidence === 'FORBIDDEN') return {reason:'HAND_LIMIT'};
    if (evidence !== 'PASS') unknown++;
  }
  return {unknown,discomfort};
}

export function classifyPosition(from,to) {
  if (!from?.reach?.length || !to?.reach?.length) return 'UNKNOWN';
  const a = new Set(from.reach), b = new Set(to.reach);
  const overlap = [...a].filter(key=>b.has(key)).length;
  return overlap === a.size && overlap === b.size ? 'PC00' : overlap ? 'PC01' : 'PC02';
}

export function evaluateTransition(from,to,contacts,time,profile={}) {
  const prior = from.contact, next = to.contact;
  const delta = next.key-prior.key;
  const same = next.finger===prior.finger;
  const ordered = (next.finger-prior.finger)*delta*(next.hand==='L'?-1:1);
  const held = contacts.some(c=>c.id===prior.id);
  const repeated = !delta && prior.id!==next.id;
  const substitution = !delta && !same && prior.id===next.id && held;
  const PC = classifyPosition(from,to);
  const conditions = [
    Boolean(to.change && !contacts.length && !repeated),
    Boolean(to.change && delta && ordered>0),
    Boolean(delta && ordered<0),
    Math.abs(delta)===1 && same && !held,
    repeated && !same && !held,
    substitution
  ];
  return conditions.map((plausible,index)=>{
    const TR = 'TR0'+(index+1);
    const skillId = TR;
    const reasons = [];
    let applicability = 'FAIL';
    if (!plausible) reasons.push('STRUCTURAL_CRITERIA');
    else if (index===5 && !profile.supportsSubstitution) {
      applicability='UNSUPPORTED';
      reasons.push('UNSUPPORTED_TR');
    } else {
      const evidence = profile.assessTransition?.({TR,from,to,contacts,time});
      if (profile.skills?.[TR]===false || evidence?.geometry===false || evidence?.timing===false) {
        reasons.push(profile.skills?.[TR]===false?'SKILL_UNAVAILABLE':evidence.geometry===false?'GEOMETRY_REJECTED':'TIME_INSUFFICIENT');
      } else {
        const timing = evidence?.timing === true && Number.isFinite(time?.seconds) && time.seconds>=0;
        if (!timing) reasons.push('UNKNOWN_TIME');
        if (evidence?.geometry!==true) reasons.push('UNKNOWN_GEOMETRY');
        applicability = reasons.length ? 'UNKNOWN' : 'PASS';
      }
      return {TR,PC,applicability,reasons,evidence:evidence??null,skillId};
    }
    return {TR,PC,applicability,reasons,evidence:null,skillId};
  });
}
