import test from 'node:test';
import assert from 'node:assert/strict';
import {automaticOctaveViolation,movementEvidence,nextFingerPotential} from '../fingering-v2/movement-evidence.mjs';
import {contextualBeginnerTransitions} from './engine.mjs';
import {experimentalProfile} from './profile.mjs';

const note=(id,key,finger,hand='R')=>({id,key,finger,hand});

test('released keys can reveal positional discomfort with a single active contact',()=>{
  const low=note('low',60,4), high=note('high',64,5);
  const previous={shape:[low],last:low};
  const evidence=movementEvidence('R',previous,[high],[],[low,high],experimentalProfile);
  assert.equal(evidence.positionalDiscomfort,1);
  assert.equal(evidence.comfortExtension,2);
  const unknown=movementEvidence('L',previous,[high],[],[low,high],experimentalProfile);
  assert.equal(unknown.positionalDiscomfort,0);
  assert.equal(unknown.positionalUnknown,1);
  assert.equal(movementEvidence('R',previous,[high],[low],[low,high],experimentalProfile).positionalDiscomfort,0);
});

test('Beginner distinguishes held octaves from a sequential octave in both hands',()=>{
  for (const [hand,lowFinger,highFinger] of [['R',1,5],['L',5,1]]) {
    const low=note('low',60,lowFinger,hand), high=note('high',72,highFinger,hand);
    const other={...low,finger:2};
    assert.equal(automaticOctaveViolation(hand,[low,high]),null);
    assert.deepEqual(automaticOctaveViolation(hand,[other,high]),['low','high']);
    assert.equal(automaticOctaveViolation(hand,[{...other,lock:2},{...high,lock:highFinger}]),null);
    assert.equal(movementEvidence(hand,{shape:[low],last:low},[high],[],[high],experimentalProfile).octaveDeviation,0);
    assert.equal(movementEvidence(hand,{shape:[other],last:other},[high],[],[high],experimentalProfile).octaveDeviation,1);
  }
});

test('repeating one key does not count as relocating one finger to a different key',()=>{
  const from=note('from',60,1), same=note('same',60,1), other=note('other',62,1);
  const previous={shape:[from],last:from};
  assert.equal(movementEvidence('R',previous,[same],[],[same],experimentalProfile).sameFingerRelocation,0);
  assert.equal(movementEvidence('R',previous,[other],[],[other],experimentalProfile).sameFingerRelocation,1);
});

test('preparation lists available measured fingers without deeming unknown poses comfortable',()=>{
  const from=note('from',60,1);
  const target=note('target',64,null);
  const position={shape:[from],active:[]};
  const confirmed=nextFingerPotential('R',position,target,experimentalProfile);
  assert(confirmed.comfortable.includes(3));
  assert(!confirmed.comfortable.includes(1));
  assert.deepEqual(nextFingerPotential('R',position,target,{assessPair:()=> 'UNKNOWN'}).comfortable,[]);
});

test('TR03-B outside a template needs evidence and an absence of simpler admissible transfer',()=>{
  const from={contact:note('from',64,1)},to={contact:note('to',62,2),change:true};
  const context={library:false,assessTransition:({TR})=>({geometry:true,timing:true})};
  function crossing(contacts,time,profile) {
    return contextualBeginnerTransitions(from,to,contacts,time,profile).find(row=>row.TR==='TR03');
  }
  const simpler=crossing([],{seconds:0.15},context);
  assert.equal(simpler.variant,'TR03-B');
  assert.equal(simpler.eligible,false);
  const confirmed=crossing([from.contact],{seconds:0.15},context);
  assert.equal(confirmed.eligible,true);
  const unknown=crossing([from.contact],{},context);
  assert.equal(unknown.eligible,false);
  assert.equal(unknown.applicability,'UNKNOWN');
});
