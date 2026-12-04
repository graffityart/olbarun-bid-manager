import test from 'node:test';
import assert from 'node:assert/strict';
import {notebookRankReadiness} from '../lib/rank-freshness.ts';
import {runPriorityRotation} from '../lib/priority-rotation.ts';
const t=Date.parse('2026-12-04T00:54:00.306Z');
const req={requestId:'r',keyword:'k',expectedHost:'example.com',device:'PC',requestedAt:t-1000,expiresAt:t+179000};
const observation={...req,collectorEnvironment:'WINDOWS_NOTEBOOK',observedAt:new Date(t).toISOString()};
test('three slow read validations can expire a rank without relaxing the 60 second limit',()=>{
 assert.equal(notebookRankReadiness(observation,req,t+60000),'fresh');
 assert.equal(notebookRankReadiness(observation,req,t+60001),'expired');
 assert.equal(notebookRankReadiness(observation,{...req,expiresAt:t+1000},t+1001),'expired');
});
test('identity mismatches and future or malformed data never become retryable expiry',()=>{
 for(const o of [{...observation,keyword:'other'},{...observation,requestId:'wrong'},{...observation,observedAt:'invalid'},{...observation,observedAt:new Date(t+1).toISOString()}])assert.equal(notebookRankReadiness(o,req,t),'invalid');
 assert.equal(notebookRankReadiness({...observation,keyword:'wrong'},req,t+90000),'invalid');
});
test('expiry after queued validation preserves the group and schedules a fresh retry without a write',async()=>{
 let now=t;const seen=[],writes=[];const rows=['a','b'].map(id=>({id,bid:700,max:3000,target:3}));
 const result=await runPriorityRotation(rows,'PC',180,{singlePass:true,openingFastLane:true,openingNewPerRetry:6,now:()=>now,stopped:async()=>false,wait:async s=>{now+=s*1000;},observe:async r=>{seen.push(r.id);return {rank:8,device:'PC',observedAt:now};},manage:async r=>{const o={...observation,observedAt:new Date(now).toISOString()},request={...req,requestedAt:now-1000,expiresAt:now+180000};now+=61000;if(notebookRankReadiness(o,request,now)==='expired')return {changed:false,status:'unknown',bid:r.bid,retrySoon:true};writes.push(r.id);return {changed:true,status:'increased',bid:1000};},apply:async()=>{throw Error('legacy write');},event:async()=>{}});
 assert.deepEqual(seen,['a','b']);assert.deepEqual(writes,[]);assert.equal(result.stopped,false);assert.equal(result.queue.entries.a.priority,0);
});
