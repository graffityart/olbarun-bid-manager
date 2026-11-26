import {tradingWindow} from './trading-hours.ts';
export function notebookDiagnostic(result: {observedAt?:string;status?:string;error?:unknown},checkerExitCode:number,finishedAt=Date.now()) {
 const observed=Date.parse(result.observedAt??'');
 const time=Number.isFinite(observed)?observed:finishedAt;
 const window=tradingWindow(time);
 const scheduleState=window.allowed?'BIDDING_HOURS':window.waitingForExposure?'EXPOSURE_DELAY':'OUTSIDE_HOURS';
 const collectionState=checkerExitCode!==0||result.error||result.status==='unknown'?'FAILED':result.status==='visible'?'VISIBLE':result.status==='not_in_observed_list'?'NOT_OBSERVED':'FAILED';
 return {observedAtKst:new Date(time+9*3600000).toISOString().replace('Z','+09:00'),timestampSource:Number.isFinite(observed)?'observation':'diagnostic',scheduleState,collectionState,bidAction:'HOLD',regionVerified:false,reason:collectionState==='FAILED'?'조회 실패 · 금액 유지':scheduleState!=='BIDDING_HOURS'?'자동입찰 운영시간 밖 · 미노출을 순위 이탈로 판단하지 않음':'지역 검증 미완료 · 조회 결과만 기록 · 금액 유지'};
}
