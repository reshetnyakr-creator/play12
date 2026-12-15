import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const here=fileURLToPath(new URL('.',import.meta.url));
const root=fileURLToPath(new URL('../../../../',import.meta.url));
function node(args,expectedStatus=0) {
  const result=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8'});
  process.stdout.write(result.stdout??'');
  if(expectedStatus) {
    assert.match(result.stderr,/AssertionError/,'mutant must be killed by its assertion');
    assert.doesNotMatch(result.stderr,/mutation anchor/,'invalid mutation must not count as detected');
  } else process.stderr.write(result.stderr??'');
  assert.equal(result.status,expectedStatus,args.join(' '));
}

node(['--test',here+'runtime.test.mjs',here+'../contracts.test.mjs',here+'../../fingering-v2/contracts.test.mjs']);
node([here+'probes.mjs',root]);
for(const mutation of ['T06','T07','T15','T17']) {
  node([here+'probes.mjs',root,mutation],1);
  console.log(mutation+' mutation detected');
}

const [directory]=process.argv.slice(2);
if(!directory) {
  console.log('Corpus acceptance and full specification gate require a directory of fresh comparison results.');
} else {
  const minimum={happy:[128,128],clocks:[186,186],creep:[1354,1352],pirate:[436,436],interstellar:[5078,5050]};
  const errors=[];
  for(const [name,[total,floor]] of Object.entries(minimum)) {
    try {
      const v3=JSON.parse(readFileSync(directory+'/'+name+'.json'));
      const base=JSON.parse(readFileSync(directory+'/'+name+'-218.json'));
      for(const field of ['sourceHash','scoreHash','locksHash','profile','libraries','options'])
        assert.deepEqual(v3[field],base[field],name+' '+field);
      assert.equal(v3.summary.attacks,total);
      assert.equal(base.summary.assignedAttacks,floor);
      assert(v3.summary.assignedAttacks>=floor,name+' '+v3.summary.assignedAttacks+'/'+floor);
      console.log('G13 '+name+' PASS');
    } catch(error) {
      errors.push(error.message);
    }
  }
  const pending=readFileSync(here+'compliance.csv','utf8').split('\n').filter(line=>
    line.includes(',ОБЯЗАТЕЛЬНЫЙ,PARTIAL,')||line.includes(',ОБЯЗАТЕЛЬНЫЙ,VIOLATED,'));
  if(pending.length)errors.push('Mandatory matrix rows with unresolved acceptance: '+pending.length);
  for(const error of errors)console.error(error);
  if(errors.length)process.exitCode=1;
}
