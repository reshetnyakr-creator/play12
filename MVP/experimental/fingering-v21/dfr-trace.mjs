import {keyboard,makeHandState,reachabilityMap} from '../fingering-v2/dfr.mjs';

const ref=n=>({id:n.id,key:n.key,finger:n.finger,releaseQ:String(n.end)});

export function createDfrTrace(profile,{fullMap=false,fullMapAttacks=[]}={}) {
  const maps={}, frames={};
  const cache=new Map();
  const detailed=new Set(fullMapAttacks);
  let queries=0,hits=0,milliseconds=0,nextMap=0;
  const profileRef={id:profile.id??'play12-author-white-keys',version:profile.version??'1'};
  function map(state,goals) {
    // This cache is local to one immutable profile and one score run.
    const key=JSON.stringify([state.configurationId,state.position,state.atQ,state.physicalContacts,
      goals?.map(g=>[g.id,g.key,g.lock,String(g.start)])??'KEYBOARD']);
    if (cache.has(key)) {hits++;return cache.get(key);}
    const started=performance.now();
    const table=reachabilityMap(state,goals);
    milliseconds+=performance.now()-started;
    queries+=table.reduce((sum,line)=>sum+line.entries.length,0);
    const id='dfr-map-'+nextMap++;
    const byFinger=table.map(({finger,entries})=>({finger,entries:entries.map(({configurationId,atQ,...entry})=>entry)}));
    maps[id]={configurationId:state.configurationId,atQ:state.atQ,profile:profileRef,keyboard:!goals,byFinger};
    cache.set(key,id);
    return id;
  }
  function record(id,hand,layer,following=[]) {
    const frame=layer.dfrFrame;
    const {before,after,at,active,last,played}=frame;
    const state=makeHandState({hand,at,shape:before,active,last,groupId:layer.groupId,profile});
    const selected=makeHandState({hand,at,shape:after,active:[...active,...played],groupId:layer.groupId,profile});
    const currentGoals=played.length?played:after.filter(n=>layer.attackRefs.includes(n.id));
    const keyboardRequested=fullMap||layer.attackRefs.some(ref=>detailed.has(ref));
    const outgoing=following.length?following:currentGoals;
    const mapRef=map(state,keyboardRequested?undefined:currentGoals);
    frames[id]={hand,atQ:state.atQ,fingers:state.fingers,configurationId:state.configurationId,position:state.position,
      profile:profileRef,groupId:layer.groupId,attackRefs:layer.attackRefs,contacts:state.physicalContacts,
      obligations:state.physicalContacts,anchors:before.map(ref),last:state.last,mapRef,
      selected:{configurationId:selected.configurationId,anchors:after.map(ref),contacts:selected.physicalContacts,
        mapRef:map(selected,keyboardRequested?undefined:outgoing)},
      futureGoals:following.map(n=>({id:n.id,key:n.key,atQ:String(n.start)})),
      transitions:layer.transitions.filter(t=>t.dfr).map(t=>({...t,targetConfigurationId:t.dfr.targetConfigurationId??selected.configurationId})),
      preference:layer.transitions.some(t=>t.dfr?.status==='PASS')?'SEE_TRANSITION_EVIDENCE':'ADVANTAGE_UNCONFIRMED',
      ...(layer.dfrPreference?{routePreference:layer.dfrPreference}:{}),
      actualContinuation:following.map(n=>({id:n.id,key:n.key,finger:n.finger,atQ:String(n.start)})),
      rejectedReasons:layer.rejectedReasons};
    delete layer.dfrFrame;
    return {id,hand,contacts:layer.priorContacts,fingers:state.fingers,dfrRef:id};
  }
  return {record,result:()=>({schema:'play12.dfr/1',profile:profileRef,palette:{
      RELAXED:'green',COMFORTABLE:'green',PRACTICAL:'yellow',OUT_OF_RANGE:'red',UNKNOWN:'gray',ACTIVE:'outline'
    },keyboard:[keyboard[0],keyboard.at(-1)],frames,maps,metrics:{queries,cacheHits:hits,milliseconds}})};
}
