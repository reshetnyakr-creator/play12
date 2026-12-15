import {patternsFor} from '../fingering-v2/structures.mjs';

export const repeatKey=r=>r.key+'#'+r.phase;

export function repeatConstraints(map,layers,blocked,options) {
  const patterns=patternsFor(layers),last=new Map(),position=new Map(),variables=new Map(),domains=new Map();
  for(const [i,layer] of layers.entries()) {
    const p=patterns.get(i);
    if(p)last.set(repeatKey(p),i);
    for(const [k,n] of layer.entries()) {
      const name=p?repeatKey(p)+':'+k:n.id;
      position.set(n.id,i);
      variables.set(n.id,name);
      if(!domains.has(name))domains.set(name,[1,2,3,4,5]);
      if(n.lock!=null&&!blocked.has(n.id))domains.set(name,domains.get(name).filter(f=>f===n.lock));
    }
  }
  if(options.ablations?.generators===false)return {patterns,last,domains:new Map(),status:'DISABLED'};
  const equations=[];
  for(const brick of map.bricks.filter(b=>['MS06','MS08'].includes(b.type))) {
    const first=new Map();
    for(const n of brick.notes) {
      if(blocked.has(n.id))continue;
      const prior=first.get(n.key);
      if(prior)equations.push([variables.get(prior.id),variables.get(n.id),0,prior.id,n.id]);
      else first.set(n.key,n);
    }
  }
  for(const b of map.bricks)for(const [i,next] of b.notes.entries()) {
    if(!i)continue;
    const prev=b.notes[i-1];
    if(blocked.has(prev.id)||blocked.has(next.id))continue;
    const delta=next.key-prev.key;
    const inPlace=map.pm.byId.get(prev.id)===map.pm.byId.get(next.id);
    const step=['MS02','MS03','MS04','MS11'].includes(b.type);
    const isNeighbor=(b.type==='MS08'&&Math.abs(delta)<=2||step&&inPlace)&&Math.abs(delta)<=2;
    if(!delta&&(b.type==='MS01'||step)||delta&&isNeighbor)equations.push([
      variables.get(prev.id),variables.get(next.id),Math.sign(delta)*(next.hand==='L'?-1:1),prev.id,next.id
    ]);
  }
  // All occurrences of a phase share one variable. Propagate only exact
  // finger relations required by the selected map and a supplied lock.
  const incidence=new Map();
  for(const e of equations)for(const name of e.slice(0,2)) {
    if(!incidence.has(name))incidence.set(name,new Set());
    incidence.get(name).add(e);
  }
  const queue=new Set(equations);
  while(queue.size) {
    const e=queue.values().next().value;
    queue.delete(e);
    const [a,b,delta]=e, da=domains.get(a),db=domains.get(b);
    if(a===b&&delta)return {patterns,last,domains:new Map(),status:'CONFLICT',equation:e};
    for(const [name,previous,next] of [[a,da,da.filter(f=>db.includes(f+delta))],[b,db,db.filter(f=>da.includes(f-delta))]]) {
      if(!next.length)return {patterns,last,domains:new Map(),status:'CONFLICT',equation:e};
      if(previous.length===next.length)continue;
      domains.set(name,next);
      for(const neighbor of incidence.get(name)??[])queue.add(neighbor);
    }
  }
  const periodic=new Map();
  for(const [i,layer] of layers.entries()) {
    const repeated=patterns.get(i);
    if(repeated)for(const [slot,n] of layer.entries())periodic.set(variables.get(n.id),{key:repeatKey(repeated),slot});
  }
  const links=new Map(),seen=new Set();
  for(const name of incidence.keys()) {
    if(seen.has(name))continue;
    const offsets=new Map([[name,0]]);
    for(const [at,offset] of offsets)for(const e of incidence.get(at)) {
      const [a,b,delta]=e;
      const next=at===a?b:a;
      const value=offset+(at===a?delta:-delta);
      if(!offsets.has(next))offsets.set(next,value);
      else if(offsets.get(next)!==value)return {patterns,last,domains:new Map(),status:'CONFLICT',equation:e};
    }
    const goals=[...offsets].filter(([id])=>periodic.has(id));
    for(const [id,offset] of offsets) {
      seen.add(id);
      if(goals.length)links.set(id,goals.map(([goal,position])=>({...periodic.get(goal),delta:position-offset})));
    }
  }
  return {patterns,last,domains:new Map([...variables].filter(([id])=>patterns.has(position.get(id)))
    .map(([id,name])=>[id,domains.get(name)])),links:new Map([...variables].flatMap(([id,name])=>
      links.has(name)?[[id,links.get(name)]]:[])),status:'PASS'};
}
