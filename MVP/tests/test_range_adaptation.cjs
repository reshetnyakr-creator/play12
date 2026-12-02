'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {analyze, performanceScore} = require('../main/range-adaptation.js');

test('range fitting counts all events and chooses the smallest common octave shift', () => {
  for (const [min, max] of [[21,108],[36,96],[40,88],[48,84],[52,76]]) {
    assert.equal(analyze([min,max],{min,max}).unavailable,0);
    assert.deepEqual(analyze([min-12,min-12,max-12],{min,max}),
      {low:min-12,high:max-12,available:1,unavailable:2,octaves:1});
    assert.equal(analyze([min+12,max+12],{min,max}).octaves,-1);
  }
  assert.equal(analyze([24,36],{min:59,max:83}).octaves,3);
  assert.equal(analyze([41,61],{min:42,max:63}).octaves,null);
  assert.equal(analyze([21,90],{min:36,max:84}).octaves,null);
  assert.equal(analyze([20,96],{min:48,max:72}).available,0);
  assert.equal(analyze([60],null),null);
});

test('each mode derives a reversible view without mutating timing or original fingers', () => {
  const events = [
    {id:'a',kind:'note',hand:'L',pitch:{midi:40,octave:2},duration_quarters:'4/1',method:{finger:5,fingering_source:'user'}},
    {id:'b',kind:'note',hand:'R',pitch:{midi:64,octave:4},duration_quarters:'1/1',method:{finger:1,fingering_source:'engine'}}
  ];
  const score = {score:{parts:[{measures:[{editor_duration_q:'4/1',events}]}]}};
  const copy = structuredClone(score);
  const der = mode => performanceScore(score,{mode,range:{min:48,max:76},octaves:1},0).score.parts[0].measures[0];
  assert.deepEqual(der('octave').events.map(e=>e.pitch.midi),[52,76]);
  assert.deepEqual(der('auto').events.map(e=>e.method.finger),[5,1]);
  assert.deepEqual(der('auto').events.map(e=>e.automaticPlayback),[true,undefined]);
  assert.equal(der('auto').events[0].method.fingering_source,'user');
  assert.deepEqual(der('exclude').events,[events[1]]);
  assert.equal(der('exclude').editor_duration_q,'4/1');
  assert.deepEqual(score,copy);
});

test('existing contact validation suppresses confirmed conflicts only in the derived score', () => {
  const editor = require('../editor/core.js');
  const {verifyFingering} = require('../main/range-adaptation.js');
  const original = {score:{parts:[{id:'P1',measures:[{events:[
    {id:'a',kind:'note',hand:'R',editor_supported:true,editor_onset_q:'0/1',duration_quarters:'2/1',voice:'1',pitch:{midi:60},method:{finger:6}},
    {id:'b',kind:'note',hand:'R',editor_supported:true,editor_onset_q:'1/1',duration_quarters:'2/1',voice:'1',pitch:{midi:62},method:{finger:2}}
  ]}]}]}};
  const copy = performanceScore(original,{mode:'octave',range:{min:60,max:84},octaves:1},0);
  verifyFingering(copy,editor,{manual:{},mode:'source'},0);
  assert.deepEqual(editor.events(copy).map(note=>note.method.finger),[null,2]);
  assert.deepEqual(editor.events(original).map(note=>note.method.finger),[6,2]);
});
