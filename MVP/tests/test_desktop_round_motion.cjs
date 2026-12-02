'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('round thumb uses fractional progress of unequal rounds, including the last round',()=>{
  const window={};
  vm.runInNewContext(fs.readFileSync(require.resolve('../renderer/play12-round-navigator.js'),'utf8'),{window});
  const {fractionalIndex,indexAt}=window.Play12RoundNavigator;
  const rounds=[{start:0,end:3},{start:3,end:8},{start:8,end:10}];
  assert.equal(fractionalIndex(rounds,1.5),.5);
  assert.equal(fractionalIndex(rounds,5.5),1.5);
  assert.equal(fractionalIndex(rounds,9),2.5);
  assert.equal(fractionalIndex(rounds,10),3);
  assert.equal(indexAt(rounds,2.9),0);
  assert.equal(indexAt(rounds,3),1);
});
