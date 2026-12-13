const test=require('node:test');
const assert=require('node:assert/strict');
const {isXpuFault,needsRestart,freeRamGiB,requiredRamGiB}=require('./sentinel-control.cjs');
const {musicJobActive,narrationJobActive,kokoroLeaseActive}=require('./local-services.cjs');
const {memoryUsers,gb}=require('./resource-monitor.cjs');

test('detects XPU device-loss and fault-latch messages',()=>{
  assert.equal(isXpuFault('level_zero backend failed with error: 20 (UR_RESULT_ERROR_DEVICE_LOST)'),true);
  assert.equal(isXpuFault('SENTINEL XPU is still faulted in process 34112.'),true);
  assert.equal(isXpuFault('ACE-Step UI did not answer /release_task.'),false);
});

test('only restarts when the fault latch belongs to the current listener',()=>{
  assert.equal(needsRestart({pid:34112},34112),true);
  assert.equal(needsRestart({pid:34112},8124),false);
  assert.equal(needsRestart({pid:null},8124),true);
});

test('does not block XPU generation based on available system RAM',()=>{
  const idle={ram:{available_gb:13.4},model:{loaded:false}};
  const loaded={ram:{available_gb:8.2},model:{loaded:true}};
  assert.equal(freeRamGiB(idle),13.4);
  assert.equal(requiredRamGiB(idle),0);
  assert.equal(requiredRamGiB(loaded),0);
  assert.equal(requiredRamGiB({ram:{available_gb:0}}),0);
});

test('keeps each local generation service alive only during its production stage or lease',()=>{
  const jobs=[{state:'In production',progress:{stage:'Generating music'}},{state:'Ready',progress:{stage:'Recording narration'}}];
  assert.equal(musicJobActive(jobs),true);
  assert.equal(narrationJobActive(jobs),false);
  assert.equal(narrationJobActive([{state:'In production',progress:{stage:'Editing'}}]),true);
  assert.equal(kokoroLeaseActive({expiresAt:5000},4000),true);
  assert.equal(kokoroLeaseActive({expiresAt:3000},4000),false);
});

test('sorts process RAM users for the sidebar memory log',()=>{
  const rows=memoryUsers([{id:7,name:'python',ramBytes:2*1024**3},{id:8,name:'chrome',ramBytes:3*1024**3}]);
  assert.equal(rows[0].name,'chrome');
  assert.equal(rows[1].name,'python');
  assert.equal(gb(1024**3),1);
});
