// Run with Node 24. Exercise the actual promotion handler without a T3 server.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const read = file => readFileSync(new URL('./src/captains/' + file, import.meta.url), 'utf8');
const logic = read('captains.logic.ts');
const hook = read('useCaptainActions.ts');
function extract(src, start, end) {
  const a = src.indexOf(start), b = src.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return stripTypeScriptTypes(src.slice(a,b).replaceAll('export ', ''));
}
const body = extract(logic,'const MAX_GROUP_NAME','const isOpen =') +
  extract(hook,'const promote = async','const placeCaptain =') + 'return promote;';
const original = Object.freeze({id:'lead',environmentId:'laptop',title:'Original lead',group:null,
  archivedAt:null,deletedAt:null,modelSelection:{model:'original'},runtimeMode:'mode',interactionMode:'interactive'});
async function run(job, change={}, groupOK=true) {
  const events=[];
  const log = name => (...args) => {events.push([name,...args]); return true};
  const deps = {
    readThreadShells:()=>[{...original,environmentId:'desktop'}, {...original,...change}],
    isListedThreadLineage:()=>true, toastManager:{add:log('error')},stackedThreadToast:x=>x,
    regroup: rows=>{log('group')(rows);return groupOK},setPinned:log('pin'),
    setAutoSettle:log('settle'),landed:(_,result)=>result,startTurn:log('turn'),
    captainBrief:x=>x.job,newMessageId:()=> 'message'
  };
  const promote = Function(...Object.keys(deps),body)(...Object.values(deps));
  const ok=await promote(original,{name:'Rename attempt',role:'Director',look:{name:'star'},tile:true},{job});
  return {events,ok};
}
test('dialog requires opt-in even if a draft job remains',()=>{
  const dialog=read('CaptainDialog.tsx');
  assert.match(dialog,/\[sendBrief, setSendBrief\] = useState\(false\)/);
  assert.ok(dialog.includes('job: sendBrief ? job.trim() : null'));
});
for(const job of [null,'  ']) test('silent promotion '+JSON.stringify(job),async()=>{
  const {events,ok}=await run(job);
  assert.ok(ok);
  assert.deepEqual(events.map(e=>e[0]),['group','pin','settle']);
  const rows=events[0][1];
  assert.equal(rows.length,1);
  assert.equal(rows[0].thread,original);
  assert.equal(rows[0].group.id,'captain-lead');
  assert.equal(rows[0].group.name,'Original lead: Director');
  assert.deepEqual(events[2][1],{environmentId:'laptop',input:{threadId:'lead',enabled:false}});
});
test('explicit briefing targets same thread and model once',async()=>{
  const {events}=await run('Review');
  const turns=events.filter(e=>e[0]==='turn');
  assert.equal(turns.length,1);
  const target=turns[0][1];
  assert.equal(target.environmentId,'laptop');
  assert.equal(target.input.threadId,'lead');
  assert.equal(target.input.modelSelection,original.modelSelection);
  assert.equal(target.input.message.text,'Review');
});
for (const change of [{delegatedFrom:'parent'},{archivedAt:'yesterday'},{group:{id:'another'}},{environmentId:'other'}])
  test('reject '+JSON.stringify(change),async()=>{
    const {events,ok}=await run('Review',change);
    assert.equal(ok,false);
    assert.deepEqual(events.map(e=>e[0]),['error']);
  });
test('failed grouping prevents later operations',async()=>{
  const {events,ok}=await run('Review',{},false);
  assert.equal(ok,false);
  assert.deepEqual(events.map(e=>e[0]),['group']);
});

const attachBody = extract(logic,'const MAX_GROUP_NAME','const isOpen =') +
  extract(hook,'async function attachImported','\n  return {\n    attachImported,') + 'return attachImported;';
const imported = { ...original, id:'import:codex:abc', providerInstanceId:'codex', projectId:'game' };
async function link(change) {
  const events=[];
  const log = name => (...args) => {events.push([name,...args]); return true};
  const deps = {
    readThreadShells:()=>[{...imported,...change}],isListedThreadLineage:()=>true,
    regroup:log('group'),setPinned:log('pin'),setAutoSettle:log('settle'),
    updateMetadata: log('title'), changeModel:log('model'),landed:(_,result)=>result,
    startTurn:log('turn')
  };
  const attach=Function(...Object.keys(deps),attachBody)(...Object.values(deps));
  const ok=await attach(imported,{name:'Director',role:'Gameplay',look:{name:'star'},tile:true},{instanceId:'codex',model:'test'});
  return {ok,events};
}
test('linking rebinds the imported ID only, restores the model and never sends work',async()=>{
  const {events,ok}=await link({});
  assert.equal(ok,true);
  assert.deepEqual(events.map(e=>e[0]),['model','title','group','pin','settle']);
  assert.equal(events[2][1][0].group.id,'captain-import-codex-abc');
});
test('refuse a stale, occupied or mismatched import target before any setting change',async()=>{
  for(const change of [{latestRun:{}},{runtime:{activeRunId:'test'}},{id:'lead'},{projectId:'other'},{group:{id:'another'}},{worktreePath:'elsewhere'},{providerInstanceId:'other'}]){
    assert.deepEqual(await link(change),{ok:false,events:[]});
  }
});
