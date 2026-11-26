import test from 'node:test';
import assert from 'node:assert/strict';
import {keywordAvailability} from '../lib/keyword-availability.ts';
import {assertCostBid} from '../lib/auto-bid.ts';
import {runPriorityRotation} from '../lib/priority-rotation.ts';
const now=1000000;
const row={id:'a',keyword:'term',group:'group',groupId:'g',bid:700,min:70,max:3000,target:3};
const kw={nccKeywordId:'a',keyword:'term',nccAdgroupId:'g',bidAmt:700,useGroupBidAmt:false,status:'ELIGIBLE',userLock:false};
const group={nccAdgroupId:'g',name:'group',adgroupType:'WEB_SITE',status:'ELIGIBLE',userLock:false};
test('ready keyword and group are eligible; paused or missing statuses produce scoped reasons',()=>{
 assert.equal(keywordAvailability(row,kw,group,now).eligible,true);
 for(const [k,g,reason] of [[{...kw,status:'PAUSED'},group,'키워드 상태 PAUSED'],[kw,{...group,status:'BUDGET_LACK'},'광고그룹 상태 BUDGET_LACK'],[{...kw,userLock:true},group,'키워드 OFF'],[kw,{...group,userLock:true},'광고그룹 OFF'],[{...kw,status:undefined},group,'키워드 상태 UNKNOWN']]){
  const a=keywordAvailability(row,k,g,now);assert.equal(a.eligible,false);assert.ok(a.reason.includes(reason));assert.equal(a.checkedAt,new Date(now).toISOString());
 }
 const a=keywordAvailability(row,{...kw,status:'unsafe response text'},group,now);assert.equal(a.keywordStatus,'UNKNOWN');
});
test('group identity and invalid amounts stay fatal even when operating status is ineligible',()=>{
 for(const [k,g] of [[{...kw,nccKeywordId:'other',status:'PAUSED'},group],[kw,{...group,nccAdgroupId:'other',status:'PAUSED'}],[{...kw,bidAmt:701,status:'PAUSED'},group],[{...kw,nccAdgroupId:'other'},group]])assert.throws(()=>keywordAvailability(row,k,g,now));
});
test('final write guard still rejects ineligible/paused status and cannot be bypassed by the precheck',()=>{
 const observation={status:'visible',source:'MAIN',device:'PC',rank:7,observedAt:new Date(now).toISOString()};
 assert.equal(keywordAvailability(row,kw,group,now).eligible,true);
 assert.throws(()=>assertCostBid(row,row,{...kw,status:'PAUSED'},group,700,1000,observation,'PC',now,'increase'),/not eligible/);
 assert.throws(()=>assertCostBid(row,row,kw,{...group,userLock:true},700,1000,observation,'PC',now,'increase'),/paused/);
});
test('one ineligible keyword does not block following bids and is not placed in urgent retry queue',async()=>{
 const rows=[row,{...row,id:'b',keyword:'b'},{...row,id:'c',keyword:'c'}],writes=[],skips=[];let time=now;
 const ports={now:()=>time,stopped:async()=>false,wait:async s=>{time+=s*1000;},checkpoint:async()=>{},apply:async()=>{},event:async()=>{},observe:async()=>({rank:9,source:'MAIN',device:'PC',observedAt:time}),manage:async r=>{
  const k={...kw,nccKeywordId:r.id,keyword:r.keyword,status:r.id==='a'?'PAUSED':'ELIGIBLE'};
  const a=keywordAvailability(r,k,group,time);
  if(!a.eligible){skips.push(r.id);return {changed:false,status:'ineligible',bid:r.bid};}
  writes.push(r.id);return {changed:true,status:'increased',bid:1000};
 }};
 const result=await runPriorityRotation(rows,'PC',180,ports);assert.deepEqual(skips,['a']);assert.deepEqual(writes,['b','c']);assert.equal(result.changes,2);assert.equal(result.stopped,false);assert.equal(result.queue.entries.a.priority,2);assert.equal(result.queue.entries.a.dueAt,now+600000);
});
test('a previously ineligible keyword is rechecked and can become eligible without any status mutation',()=>{
 const blocked=keywordAvailability(row,{...kw,status:'PAUSED'},group,now);const ready=keywordAvailability(row,kw,group,now+600000);
 assert.equal(blocked.eligible,false);assert.equal(ready.eligible,true);assert.equal(ready.reason,'');assert.equal(kw.status,'ELIGIBLE');
});
test('network/write errors still terminate the rotation without retrying a write',async()=>{
 for(const message of ['Naver API HTTP 500','write result is uncertain']){
  let writes=0;
  const ports={now:()=>now,stopped:async()=>false,wait:async()=>{},checkpoint:async()=>{},apply:async()=>{},event:async()=>{},observe:async()=>({rank:9,source:'MAIN',device:'PC',observedAt:now}),manage:async()=>{writes++;throw Error(message);}};
  await assert.rejects(()=>runPriorityRotation([row,{...row,id:'b'}],'PC',180,ports),new RegExp(message));assert.equal(writes,1);
 }
});
