const specialWarning='Это многозвучие физически сложно исполнить с учётом возможностей вашей кисти. Рассмотрите адаптированный способ исполнения.';
const specialPitch=note=>note.pitch;
const specialEpsilon=1e-8;

function whiteNeighborPairs(keys,isBlack){
  return keys.slice(1).flatMap((key,i)=>{
    const low=keys[i];
    return !isBlack(low)&&!isBlack(key)&&key-low<=2?[[low,key]]:[];
  });
}

function specialThumbPlans(keys,pair,hand){
  const ordered=hand==='R'?keys:keys.slice().reverse();
  if(ordered[0]!==pair[hand==='R'?0:1])return [];
  const other=ordered.filter(key=>!pair.includes(key));
  const tail=(count,previous)=>count? [2,3,4,5].filter(f=>f>previous)
    .flatMap(f=>tail(count-1,f).map(fs=>[f,...fs])):[[]];
  return tail(other.length,1).map(fs=>new Map([...pair.map(key=>[key,1]),...other.map((key,i)=>[key,fs[i]])]));
}

function specialResult(id,code,attacks,validation,evidence,evidenceGap){
  const state=!validation.ok?'REJECTED':evidenceGap||validation.pending.length?'NEEDS_VERIFICATION':'VERIFIED';
  return {id,code,state,attacks,evidence,validation,reasons:[
    ...validation.failures,...validation.pending,...(evidenceGap?[{code:evidenceGap}]:[])
  ]};
}

export function buildSpecialExecution({structures,groups,hand,byId,isBlack,verify,thumbEvidence}){
  return structures.map(s=>{
    const notes=s.attackIds.map(byId);
    const keys=[...new Set(notes.map(specialPitch))].sort((a,b)=>a-b);
    const options=[];
    const rejected=[];
    const id=code=>s.id+':'+code+':'+(options.filter(o=>o.code===code).length+1);
    const toExecution=(note,finger,onset=note.time,end=note.end)=>({id:note.id,key:note.pitch,finger,onset,end});
    for(const pair of whiteNeighborPairs(keys,isBlack)){
      const evidence=thumbEvidence(pair);
      if(evidence==='DENIED'){
        rejected.push({code:'SE02',pair,reason:'INDIVIDUAL_DOUBLE_THUMB_DENIED'});continue;
      }
      const plans=specialThumbPlans(keys,pair,hand);
      if(!plans.length)rejected.push({code:'SE02',pair,reason:'DOUBLE_THUMB_INCOMPATIBLE_WITH_STANDARD_HAND_ORDER'});
      for(const plan of plans){
        const attacks=notes.map(note=>toExecution(note,plan.get(note.pitch)));
        const result=specialResult(id('SE02'),'SE02',attacks,verify(attacks,pair),{pair,individual:evidence},
          evidence==='UNKNOWN'?'INDIVIDUAL_DOUBLE_THUMB_UNCONFIRMED':null);
        options.push(result);
      }
    }
    if(!options.some(o=>o.code==='SE02')&&!rejected.some(r=>r.code==='SE02'))
      rejected.push({code:'SE02',reason:'NO_NEIGHBORING_WHITE_KEYS'});

    const batches=[...new Set(notes.map(n=>n.group))].map(group=>notes.filter(n=>n.group===group));
    for(const order of ['ASCENDING','DESCENDING'])for(const articulation of ['KEEP_RELEASES','DETACHED_DRAFT']){
      const timed=batches.flatMap(batch=>{
        const group=batch[0].group, start=groups[group].time;
        const stop=Math.min(...batch.map(n=>n.end),groups[group+1]?.time??Infinity);
        const sorted=batch.slice().sort((a,b)=>(a.pitch-b.pitch)*(order==='ASCENDING'?1:-1));
        return sorted.map((n,i)=>{
          const onset=start+i*(stop-start)/sorted.length;
          const next=start+(i+1)*(stop-start)/sorted.length;
          const carries=n.sourceIds?.length>1||n.end>(groups[group+1]?.time??Infinity)+specialEpsilon;
          const end=articulation==='DETACHED_DRAFT'&&i<sorted.length-1&&!carries?next:n.end;
          return {n,onset,end};
        });
      });
      if(timed.some(({onset,end},i)=>onset>=end-specialEpsilon||
          (i&&onset<=timed[i-1].onset+specialEpsilon))){
        rejected.push({code:'SE01',order,articulation,reason:'NO_DISTINCT_TIMES_IN_ORIGINAL_WINDOW'});continue;
      }

      // Any prefix already ruled out by the physical model can be
      // discarded. No timing hypothesis is promoted to a verified plan.
      const checks={testedPrefixes:0,excludedBy:{}};
      const search=(index,path)=>{
        if(index===timed.length)return path;
        const {n,onset,end}=timed[index];
        for(const finger of [1,2,3,4,5]){
          const next=[...path,toExecution(n,finger,onset,end)];
          const result=verify(next,null,{stageIds:s.attackIds,until:onset,provisional:true});
          checks.testedPrefixes++;
          if(result.ok){
            const solution=search(index+1,next);
            if(solution)return solution;
          }else for(const reason of new Set(result.failures.map(r=>r.code)))
            checks.excludedBy[reason]=(checks.excludedBy[reason]??0)+1;
        }
        return null;
      };
      const path=search(0,[]);
      if(path)options.push(specialResult(id('SE01'),'SE01',path,verify(path,null,{provisional:true}),
        {order,articulation,timeBasis:'DRAFT_EQUAL_SUBDIVISION_WITHIN_ORIGINAL_WINDOW',...checks},'ARPEGGIATION_ORDER_AND_TIMING_UNCONFIRMED'));
      else rejected.push({code:'SE01',order,articulation,reason:'NO_TESTED_DRAFT_PATH',...checks});
    }
    return {structureId:s.id,attackIds:s.attackIds,status:options.some(v=>v.state==='VERIFIED')?
      'SPECIAL_AVAILABLE':options.some(v=>v.state==='NEEDS_VERIFICATION')?'SPECIAL_REQUIRED':'SPECIAL_UNAVAILABLE',
      warning:specialWarning,options,rejected};
  });
}
