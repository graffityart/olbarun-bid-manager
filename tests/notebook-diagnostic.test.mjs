import test from 'node:test';
import assert from 'node:assert/strict';
import {notebookDiagnostic} from '../lib/notebook-diagnostic.ts';
test('notebook absence outside hours and Sunday never suggests a bid increase',()=>{
 for(const observedAt of ['2026-11-26T23:54:00+09:00','2026-11-29T10:00:00+09:00']){
 const r=notebookDiagnostic({observedAt,status:'not_in_observed_list'},0);
 assert.equal(r.scheduleState,'OUTSIDE_HOURS');assert.equal(r.bidAction,'HOLD');assert.match(r.reason,/운영시간 밖/);
 }
});
test('exposure delay, in-hours observation and errors remain read only',()=>{
 const run=(time,status='visible',code=0)=>notebookDiagnostic({observedAt:'2026-11-26T'+time+'+09:00',status},code);
 assert.equal(run('05:00:00').scheduleState,'EXPOSURE_DELAY');
 const r=run('05:30:00');assert.equal(r.scheduleState,'BIDDING_HOURS');assert.equal(r.regionVerified,false);assert.equal(r.bidAction,'HOLD');
 assert.equal(run('19:59:59','unknown',1).collectionState,'FAILED');
 assert.equal(run('20:00:00').scheduleState,'OUTSIDE_HOURS');
});
