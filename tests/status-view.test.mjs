import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeRanks,mergeJobs,mergeLogs,statusSince,fullStatusRequired} from '../lib/status-view.ts';
test('incremental ranks keep other devices and reject older responses',()=>{
 const previous=[{id:'a',device:'PC',rank:8,observedAt:'2026-11-30T00:00:00Z'},{id:'a',device:'MOBILE',rank:2,observedAt:'2026-11-30T00:00:00Z'}];
 const next=mergeRanks(previous,[{id:'a',device:'PC',rank:3,observedAt:'2026-11-30T00:00:05Z'}]);assert.equal(next.length,2);assert.equal(next[0].rank,3);assert.equal(next[1].rank,2);
 assert.equal(mergeRanks(next,previous)[0].rank,3);
 assert.equal(mergeRanks(next,[{...next[0],optimization:{status:'goal'}}])[0].optimization.status,'goal');
});
test('compact job updates preserve resume IDs only for the same job',()=>{
 const old=[{jobId:'1',group:'a',ids:['x'],state:'running'}];assert.deepEqual(mergeJobs(old,[{jobId:'1',group:'a',state:'stopped'}])[0].ids,['x']);assert.equal(mergeJobs(old,[{jobId:'2',group:'a',state:'running'}])[0].ids,undefined);
});
test('overlapping logs merge without duplicating history or dropping old entries',()=>{
 const a={jobId:'a',keywordId:'1',time:'2026-11-30T00:00:00Z',before:80,after:380},b={...a,time:'2026-11-30T00:01:00Z',before:380,after:680};assert.deepEqual(mergeLogs([a],[b,a]),[b,a]);
});
test('status overlap catches late updates and long hidden tabs request a full refresh',()=>{
 const now=Date.parse('2026-11-30T00:10:00Z');assert.equal(statusSince('2026-11-30T00:09:55Z',now),'2026-11-30T00:07:55.000Z');assert.equal(fullStatusRequired('2026-11-29T23:00:00Z',now),true);assert.equal(fullStatusRequired('bad',now),true);assert.equal(fullStatusRequired('2026-11-30T00:10:00Z',now),false);
});
