import {authorHand, white, assessPose} from '../fingering-v2/model.mjs';

export const keys = Array.from({length:88},(_,i)=>i+21);
export const profileInfo = Object.freeze({id:'play12-author-white-keys',version:'1',
  source:'v2.0.2 authorHand; FE 0.14 Hand Profile',units:'semitones',
  fields:['MinPrac','MinComf','MinRel','MaxRel','MaxComf','MaxPrac'],
  limits:['right hand direct landmarks only','left mirror experimental','mixed geometry uncalibrated'],
  status:'EXPERIMENTAL'});

export const experimentalProfile = {
  ...authorHand,
  assessPair({hand,low,high}) {
    if (!white(low.key)||!white(high.key)) return 'UNKNOWN';
    const a=hand==='R'?low.finger:high.finger;
    const b=hand==='R'?high.finger:low.finger;
    const limits=authorHand.measured[String(a)+b];
    if (!limits) return 'UNKNOWN';
    const d=high.key-low.key;
    // Unverified minimums and mirrored observations never become hard limits.
    if (hand==='L' || (d===limits[0]&&[15,25].includes(a*10+b))) return 'UNKNOWN';
    if (d>=limits[2]&&d<=limits[3]) return 'NATURAL';
    if (d>=limits[1]&&d<=limits[4]) return 'COMFORTABLE';
    if (d>=limits[0]&&d<=limits[5]) return 'PRACTICAL';
    return 'UNKNOWN';
  }
};

export function fingerPotential(hand,held,profile=experimentalProfile,at=null) {
  return [1,2,3,4,5].map(finger=>{
    const current=held.find(c=>c.finger===finger);
    const zones={natural:[],comfortable:[],practical:[],unknown:[],blocked:[]};
    for (const key of keys) {
      if (current?.key===key) continue;
      if (current||held.some(c=>c.key===key)) { zones.blocked.push(key); continue; }
      if (!held.length) {zones.unknown.push(key);continue;}
      const pose=[...held,{finger,key}];
      const check=assessPose(hand,pose,profile);
      if (check.reason) {zones.blocked.push(key);continue;}
      if (check.unknown) {zones.unknown.push(key);continue;}
      const natural=held.every(c=>profile.assessPair?.({hand,
        low:c.key<key?c:pose.at(-1),high:c.key<key?pose.at(-1):c})==='NATURAL');
      zones[check.discomfort?'practical':natural?'natural':'comfortable'].push(key);
    }
    return {finger,status:current?'ACTIVE':'FREE',contactId:current?.id??null,
      heldKey:current?.key??null,releaseQ:current?String(current.end):null,atQ:at,zones};
  });
}
