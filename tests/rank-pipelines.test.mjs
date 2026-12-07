import test from 'node:test';
import assert from 'node:assert/strict';
import {rankPipelines} from '../lib/shared-work.ts';
const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve};};
test('the next search progresses during slow bid validation, with one search and one write at a time',async()=>{
 const p=rankPipelines(),writeStarted=gate(),releaseWrite=gate(),searchStarted=gate(),releaseSearch=gate();let searches=0,writes=0,searchPeak=0,writePeak=0;const events=[];
 const firstWrite=p.write(async()=>{writes++;writePeak=Math.max(writePeak,writes);events.push('write-a');writeStarted.resolve();await releaseWrite.promise;writes--;});await writeStarted.promise;
 const firstSearch=p.search(async()=>{searches++;searchPeak=Math.max(searchPeak,searches);events.push('search-b');searchStarted.resolve();await releaseSearch.promise;searches--;});
 await searchStarted.promise;assert.deepEqual(events,['write-a','search-b']);
 const secondSearch=p.search(async()=>{searches++;searchPeak=Math.max(searchPeak,searches);events.push('search-c');searches--;});
 const secondWrite=p.write(async()=>{writes++;writePeak=Math.max(writePeak,writes);events.push('write-b');writes--;});
 assert.ok(!events.includes('write-b'));assert.ok(!events.includes('search-c'));releaseSearch.resolve();await Promise.all([firstSearch,secondSearch]);releaseWrite.resolve();await Promise.all([firstWrite,secondWrite]);assert.equal(searchPeak,1);assert.equal(writePeak,1);
});
test('a failed search or ambiguous write never retries itself or blocks the other pipeline',async()=>{
 const p=rankPipelines();let attempts=0;await assert.rejects(p.write(async()=>{attempts++;throw Error('uncertain PUT');}));assert.equal(await p.search(async()=>7),7);assert.equal(attempts,1);
 await assert.rejects(p.search(async()=>{throw Error('403')}));assert.equal(await p.search(async()=>8),8);
});
