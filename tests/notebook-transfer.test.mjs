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
test('task authentication cannot be reused on the observation endpoint',async()=>{
 const {NOTEBOOK_TASK_ENDPOINT}=await import('../lib/notebook-transfer.ts');
 const sig=notebookSignature('{}',timestamp,secret,NOTEBOOK_TASK_ENDPOINT);
 assert.equal(validNotebookSignature('{}',timestamp,sig,secret,now,NOTEBOOK_TASK_ENDPOINT),true);
 assert.equal(validNotebookSignature('{}',timestamp,sig,secret,now),false);
});
test('only the requested fresh notebook result can reach a bid decision',async()=>{
 const {requestedNotebookObservation}=await import('../lib/notebook-transfer.ts');
 const request={requestId:'abcd',keyword:'부산철거',expectedHost:'lastwar.co.kr',device:'PC',requestedAt:now-1000,expiresAt:now+180000};
 const o={...request,collectorEnvironment:'WINDOWS_NOTEBOOK',observedAt:new Date(now).toISOString()};
 assert.equal(requestedNotebookObservation(o,request,now),true);
 for(const patch of [{requestId:'old'},{device:'MOBILE'},{keyword:'다른키워드'},{expectedHost:'other.kr'},{collectorEnvironment:'VPS'},{observedAt:new Date(now-2000).toISOString()}])assert.equal(requestedNotebookObservation({...o,...patch},request,now),false);
 assert.equal(requestedNotebookObservation(o,request,now+60001),false);
 assert.equal(requestedNotebookObservation(o,{...request,expiresAt:now-1},now),false);
});
