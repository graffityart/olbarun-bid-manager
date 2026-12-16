import test from 'node:test';
import assert from 'node:assert/strict';
import {collectorConfigured,observationScope} from '../lib/rank-scope.ts';
import {notebookObservation} from '../lib/notebook-transfer.ts';

test('nationwide collector requires explicit enablement without a Busan location gate',()=>{
 assert.equal(collectorConfigured({NOTEBOOK_RANKS_ENABLED:'1'}),true);
 for(const value of [undefined,'0','true'])assert.equal(collectorConfigured({NOTEBOOK_RANKS_ENABLED:value}),false);
});
test('observation identifies nationwide targeting without claiming geographic proof',()=>{
 const now=Date.now();
 const input={collectorEnvironment:'WINDOWS_NOTEBOOK',device:'PC',keyword:'컴퓨터매입',expectedHost:'example.com',observedAt:new Date(now).toISOString(),status:'visible',rank:3,source:'MAIN',adId:'nad-a001-01-123',rankScope:'BUSAN',region:{code:'KR-26',verified:true}};
 const result=notebookObservation(input,now);
 assert.equal(result.rankScope,'NATIONWIDE');assert.equal(result.region.code,'KR');assert.equal(result.region.verified,false);
 assert.equal(result.region.verificationMethod,'none');assert.deepEqual(result.region,observationScope().region);
 assert.throws(()=>notebookObservation({...input,observedAt:new Date(now-60001).toISOString()},now),/Stale/);
 assert.throws(()=>notebookObservation({...input,collectorEnvironment:'VPS'},now),/Invalid/);
});
