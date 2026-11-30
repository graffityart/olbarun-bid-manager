import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileCostBaseline} from '../lib/cost-baseline.ts';
import {costDecision} from '../lib/cost-policy.ts';
test('actual 80 replaces stale 3020 policy only with no unresolved change; a new post-reflection rank is required',()=>{
 const now=1000000,previous={context:'old',stable:2,appliedBid:3020,lastObservation:100,changedAt:0,cooldownUntil:0,goodBid:3020};
 const r=reconcileCostBaseline(previous,80,now,false);assert.equal(r.blocked,false);assert.equal(r.state.appliedBid,80);assert.equal(r.state.stable,0);assert.equal(r.state.goodBid,undefined);
 const input={bid:80,min:70,max:3020,target:2,rank:20,source:'MORE',device:'PC',group:'g',observedAt:now,now,waitSeconds:180};
 assert.equal(costDecision(input,r.state).action,'hold');
 const d=costDecision({...input,now:now+180000,observedAt:now+180000},r.state);assert.equal(d.action,'increase');assert.equal(d.next,380);
});
test('unknown write and pending reduction are never cleared by baseline reconciliation',()=>{
 const prior={context:'g',stable:0,lastObservation:0,changedAt:0,cooldownUntil:0,appliedBid:1000,pending:{before:1010,after:1000}};
 assert.equal(reconcileCostBaseline(prior,80,1000000,false).blocked,true);
 assert.equal(reconcileCostBaseline({...prior,pending:undefined},80,1000000,true).blocked,true);
 assert.equal(reconcileCostBaseline(prior,1000,1000000,false).state,prior);
});
