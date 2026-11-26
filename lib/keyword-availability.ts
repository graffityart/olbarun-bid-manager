import {cappedActualBid} from './auto-bid.ts';
const safeStatus=(value:unknown)=>typeof value==='string'&&/^[A-Z0-9_]{1,64}$/.test(value)?value:'UNKNOWN';
// Identity and bid validation remain fatal. Only a known pre-write operating
// status can be handled as a skip; no API/PUT failures are caught here.
export function keywordAvailability(row:any,keyword:any,group:any,now:number){
 cappedActualBid(row,keyword,group);
 if(!Number.isFinite(now))throw Error('Invalid availability time');
 const keywordStatus=safeStatus(keyword.status),groupStatus=safeStatus(group.status);
 const keywordPaused=!!keyword.userLock,groupPaused=!!group.userLock;
 const reasons:string[]=[];
 if(keywordPaused)reasons.push('키워드 OFF');
 if(groupPaused)reasons.push('광고그룹 OFF');
 if(keywordStatus!=='ELIGIBLE')reasons.push(`키워드 상태 ${keywordStatus}`);
 if(groupStatus!=='ELIGIBLE')reasons.push(`광고그룹 상태 ${groupStatus}`);
 return {eligible:reasons.length===0,keywordStatus,groupStatus,keywordPaused,groupPaused,reason:reasons.join(' · '),checkedAt:new Date(now).toISOString()};
}
