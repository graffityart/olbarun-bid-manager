import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {rankCapturePath} from '../lib/rank-capture.mjs';
import {regionalRankVerified,unverifiedRegionalObservation} from '../lib/regional-rank.ts';
test('capture uses OS temp directory or explicit per-run directory',()=>{
 assert.equal(rankCapturePath('PC','main'),join(tmpdir(),'olbarun-rank-pc-main.png'));
 assert.equal(rankCapturePath('MOBILE','more-2','captures'),join('captures','olbarun-rank-mobile-more-2.png'));
 for(const stage of ['../other','more-8','',null])assert.throws(()=>rankCapturePath('PC',stage));assert.throws(()=>rankCapturePath('../PC','main'));
});
test('notebook captures never assert verified regional provenance',()=>{
 const now=1000000;const o=unverifiedRegionalObservation({keyword:'부산철거',expectedHost:'lastwar.co.kr',device:'PC',status:'visible',rank:1,observedAt:new Date(now).toISOString()},'WINDOWS_NOTEBOOK');
 assert.equal(o.region.verified,false);assert.match(o.region.reason,/Notebook/);assert.equal(regionalRankVerified(o,{now,device:'PC',keyword:o.keyword,host:o.expectedHost}),false);
});
