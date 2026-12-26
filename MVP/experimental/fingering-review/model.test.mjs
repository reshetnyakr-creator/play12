import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnostic,exportReview,importReview,openReference,reviewStats,selectIds,unchecked,validatedReview,yellowGroups} from './model.mjs';

function fixture(){
  const attacks=[
    {id:1,key:60,finger:1,group:0,brickId:'b',structureId:'s',type:'MS05',onset:0,end:2,zone:'GREEN'},
    {id:2,key:64,finger:3,group:1,brickId:'b',structureId:'r',type:'MS08',onset:1,end:2,zone:'YELLOW',decision:1},
    {id:3,key:64,finger:3,group:2,brickId:'b',structureId:'r',type:'MS08',onset:3,end:4,zone:'YELLOW'},
    {id:4,key:70,finger:null,group:3,brickId:'c',structureId:'a',type:'MS05',onset:5,end:6}
  ];
  return openReference({format:'play12-review-reference/1',source:'source',sourceHash:'test-hash',trackId:'P1:1',identity:'test',
    origin:'base',report:{profile:{name:'unit'},primary:{hand:'R',routeId:'m',attacks,
      decisions:[{id:1,chosen:null,attempts:[{check:{ok:false,reasons:[{code:'F01'}]}}]}],
      specialExecution:[{structureId:'a',attackIds:[4],options:[{id:'se02',state:'NEEDS_VERIFICATION'}]}]},
      noteStructures:{groups:[{heldFrom:[]},{heldFrom:[1]},{heldFrom:[]},{heldFrom:[]}],
        routes:[{id:'m',bricks:[{id:'b'},{id:'c'}],candidates:{s:{},r:{},a:{}}}]},
      audit:{summary:{total:4},boundaryChecks:[{incoming:[{id:4}],outgoing:[{id:3}],category:'AWAITING_ADAPTATION'}]}}});
}
test('immutable original, canonical note group, brick, structure and reversed range',()=>{
  const ref=fixture();
  assert.throws(()=>{ref.notes.get(2).finger=5;},TypeError);
  assert.deepEqual(selectIds(ref,2,'group'),[2]);
  assert.deepEqual(selectIds(ref,2,'structure'),[2,3]);
  assert.deepEqual(selectIds(ref,2,'brick'),[1,2,3]);
  assert.deepEqual(selectIds(ref,4,'range',2),[2,3,4]);
});
test('expert statistics stay separate from FE zones and duplicate fragment ratings',()=>{
  const ref=fixture(), row={ids:[1,2],physical:'Комфортно',pedagogy:unchecked,comment:'Review',checked:false};
  const draft=validatedReview(ref,{fingers:{2:4},reviews:[row,row],special:{se02:'confirmed'}});
  assert.deepEqual(reviewStats(ref,draft),{reviewed:2,unreviewed:2,comments:2,confirmedAdaptations:1,adaptations:1,changed:1});
  assert.deepEqual(importReview(ref,exportReview(ref,draft)),draft);
  assert.equal(exportReview(ref,draft).original[1].finger,3);
  assert.equal(exportReview(ref,draft).expert[1].finger,4);
  assert.throws(()=>importReview(ref,{...exportReview(ref,draft),reference:'other'}),/другому/);
  assert.throws(()=>validatedReview(ref,{...draft,fingers:{99:3}}),/Неизвестная/);
});
test('yellow groups separate different held configurations; trace is source evidence',()=>{
  const ref=fixture();
  assert.equal(yellowGroups(ref,'finger').length,2);
  assert.equal(diagnostic(ref,2).held[0].id,1);
  assert.equal(diagnostic(ref,2).decision.attempts[0].check.reasons[0].code,'F01');
  assert.equal(diagnostic(ref,4).transitions.incoming.category,'AWAITING_ADAPTATION');
});
