import test from 'node:test';
import assert from 'node:assert/strict';
import {contextualChoices} from '../fingering-v2/contextual-priority.mjs';

const layers=[[{id:'one',start:0}],[{id:'two',start:1}],[{id:'exit',start:2}]];
const scoreMove=(records,shift=0,discomfort=0,status='APPLIED')=>({
  status,records,physical:{discomfort},motion:{change:Boolean(shift),transitions:shift?[{}]:[],unknown:shift},
  position:{active:[],finger:records[0].finger}
});
function experiment(mode) {
  const subject={status:'APPLIED',candidateId:'primary',structureId:'segment',rank:0};
  const primary={move:scoreMove([{id:'one',finger:1}],1),plan:[scoreMove([{id:'two',finger:1}])],
    attempts:[subject]};
  const choices=contextualChoices(0,{active:[],plan:[],commitments:new Map(),arpEvidence:new Map()},primary,{
    layers,width:16,blocked:new Map(),ownsLayer:()=>false,libraryVariants:function*(){return [];},
    placements:function*(layer) {
      for (const finger of layer[0].id==='exit'?[1]:[1,2]) yield layer.map(note=>({...note,finger}));
    },
    inspect:function*(state,records) {
      const note=records[0];
      if (note.id==='exit') return scoreMove(records,(state.finger===1||mode==='tie'||mode==='unmeasured')?1:0);
      if (note.finger===1) return scoreMove(records,note.id==='one'?1:0);
      if (mode==='hard') return scoreMove(records,0,0,'REJECTED');
      if (mode==='budget') return scoreMove(records,0,0,'BUDGET');
      const result=scoreMove(records,['tie','unmeasured'].includes(mode)&&note.id==='one'?1:0,mode==='comfort'?1:0);
      if (mode==='positional') result.quality={positionalDiscomfort:1};
      if (mode==='unmeasured') result.quality={positionalUnknown:1};
      return result;
    }
  }).next().value;
  return {primary,choices};
}

test('complete contextual improvement preserves primary and records its exit witness',()=>{
  const {primary,choices}=experiment('better');
  assert.equal(choices[0].move,primary.move);
  assert(choices.some(choice=>choice.context.selected?.witness.dominates));
  assert(choices.slice(1).every(choice=>choice.plan.at(-1).records[0].id==='exit'));
});

for (const mode of ['tie','hard','comfort','positional','unmeasured','budget']) test('retains the primary on '+mode,()=>{
  const {primary,choices}=experiment(mode);
  assert.equal(choices[0].move,primary.move);
  assert.equal(choices.length,1);
});
