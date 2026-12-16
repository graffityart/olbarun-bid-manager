// Account 2 targets nationwide exposure. A collector reports its own observation,
// never evidence of a uniform rank across every location in Korea.
export const RANK_SCOPE = 'NATIONWIDE';
export function collectorConfigured(env:{NOTEBOOK_RANKS_ENABLED?:string}) {
 return env.NOTEBOOK_RANKS_ENABLED === '1';
}
export function observationScope() {
 return {rankScope:RANK_SCOPE,region:{code:'KR',verified:false,verificationMethod:'none',reason:'Nationwide targeting; rank observed at the connected collector only'}};
}
export function collectorRankObservation<T extends object>(observation:T,_collectorEnvironment?:string) {
 return {...observation,...observationScope()};
}
