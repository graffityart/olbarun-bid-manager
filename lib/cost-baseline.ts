import type {CostState} from './cost-policy.ts';
// A confirmed external baseline can replace stale optimisation memory, but an
// uncertain write/reduction is never discarded and no bid is sent here.
export function reconcileCostBaseline(previous:CostState|null|undefined,actual:number,now:number,unconfirmedAttempt:boolean){
 if(!Number.isInteger(actual)||actual<70||actual%10||!Number.isFinite(now))throw Error('Invalid effective bid');
 if(unconfirmedAttempt)return {blocked:true,state:previous??null};
 if(previous?.appliedBid===actual)return {blocked:false,state:previous};
 if(previous?.pending)return {blocked:true,state:previous};
 return {blocked:false,state:{context:previous?.context??'',appliedBid:actual,stable:0,lastObservation:0,changedAt:now,cooldownUntil:0} satisfies CostState};
}
