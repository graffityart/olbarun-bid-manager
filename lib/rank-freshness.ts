import {requestedNotebookObservation} from './notebook-transfer.ts';
// Only a formerly valid, matching observation may be retried as an expiry.
// Wrong identities, future timestamps and malformed requests stay hard failures.
export function notebookRankReadiness(observation:any,request:any,now:number):'fresh'|'expired'|'invalid'{
 const observed=Date.parse(observation?.observedAt);
 if(!Number.isFinite(now)||!Number.isFinite(observed)||observed>now)return 'invalid';
 if(!requestedNotebookObservation(observation,request,observed))return 'invalid';
 return now-observed>60000||now>request.expiresAt?'expired':'fresh';
}
