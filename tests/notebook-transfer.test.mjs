import test from 'node:test';
import assert from 'node:assert/strict';
import {notebookSignature,validNotebookSignature,notebookObservation} from '../lib/notebook-transfer.ts';
const now=1800000000000,secret='a'.repeat(64),timestamp=String(now),body='{"rank":8}';
test('collector signatures bind payload, timestamp and dedicated secret',()=>{
 const sig=notebookSignature(body,timestamp,secret);
 assert.equal(validNotebookSignature(body,timestamp,sig,secret,now),true);
 for(const [b,t,s,k,n] of [[body+' ',timestamp,sig,secret,now],[body,String(now+1),sig,secret,now],[body,timestamp,sig,'b'.repeat(64),now],[body,timestamp,sig,secret,now+60001],[body,timestamp,sig,undefined,now],[body,String(now+5001),sig,secret,now],[body,timestamp,'bad',secret,now]])assert.equal(validNotebookSignature(b,t,s,k,n),false);
});
test('accepted notebook result strips provenance claims, credentials and captures',()=>{
 const input={collectorEnvironment:'WINDOWS_NOTEBOOK',device:'PC',keyword:'부산상가철거',expectedHost:'lastwar.co.kr',observedAt:new Date(now).toISOString(),status:'visible',rank:8,source:'MAIN',adId:'nad-a001-01-123',region:{verified:true},secret:'private',capturePaths:['C:/private']};
 const result=notebookObservation(input,now);assert.equal(result.region.verified,false);assert.equal(result.mode,'read-only');assert.equal(result.rank,8);assert.equal('secret' in result,false);assert.equal('capturePaths' in result,false);
 for(const patch of [{collectorEnvironment:'VPS'},{rank:0},{source:null},{observedAt:new Date(now-60001).toISOString()},{status:'unknown',rank:8},{adId:null}])assert.throws(()=>notebookObservation({...input,...patch},now));
 assert.equal(notebookObservation({...input,status:'unknown',rank:null},now).rank,null);
});
