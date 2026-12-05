'use strict';

const {run,snapshot}=require('../docs/research/stage-3-2-0-fingering-engine-v1-2/engine.cjs');

function calculateV12(score,profile,manual){
  const start=performance.now();
  const result=run(snapshot(score,{profile,manual}));
  if(!result.validation.ok)throw Error(result.validation.failures.join(', '));
  const entries=Object.entries(result.assignments);
  const assigned=entries.filter(([,note])=>note.finger!=null).length;
  const statuses=Object.values(result.attempts).map(attempt=>attempt.status);
  const excluded=new Set(result.rejected.flatMap(rejection=>
    result.contacts.find(contact=>contact.id===rejection.contact)?.ids??[]));
  const unassignedReasons=Object.fromEntries(entries.filter(([,note])=>note.finger==null)
    .map(([id])=>[id,excluded.has(id)?'EXCLUDED':'NOT_PROCESSED']));
  return {
    version:'1.2.2',profile,assigned,total:entries.length,coverage:entries.length?assigned/entries.length:1,
    unassignedReasons,assignments:Object.fromEntries(entries.map(([id,note])=>[id,note.finger])),
    contactAssignments:result.map,contacts:result.contacts,
    warnings:[],validation:{conflicts:[],warnings:result.validation.chordOrder,physical:'unknown'},
    search_status:statuses.includes('budget')?'budget_exhausted':assigned===entries.length&&!result.validation.chordOrder.length?'complete':'partial',
    elapsed_ms:performance.now()-start
  };
}

module.exports={calculateV12};
