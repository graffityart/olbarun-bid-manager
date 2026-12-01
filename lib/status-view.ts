// Only runtime fields cross the database/network boundary during polling.
export const RANK_VIEW_SQL="(data::jsonb - ARRAY['ads','mainAds','moreAds','capturePaths','captureEvidence','pageDiagnostics','notebookRequest'])::text";
export const JOB_VIEW_SQL=`jsonb_build_object('jobId',data::jsonb->'jobId','state',data::jsonb->'state','group',data::jsonb->'group','groupName',data::jsonb->'groupName','device',data::jsonb->'device','total',data::jsonb->'total','completed',data::jsonb->'completed','cycle',data::jsonb->'cycle','message',data::jsonb->'message','stage',data::jsonb->'stage','errorCode',data::jsonb->'errorCode','scheduleWaiting',data::jsonb->'scheduleWaiting','nextStartAt',data::jsonb->'nextStartAt','updatedAt',data::jsonb->'updatedAt','unavailableCount',data::jsonb->'unavailableCount','strategy',data::jsonb->'strategy','lowestRank',data::jsonb->'lowestRank','waitSeconds',data::jsonb->'waitSeconds','checkpoint',CASE WHEN jsonb_typeof(data::jsonb->'checkpoint')='object' THEN jsonb_build_object('phase',data::jsonb->'checkpoint'->'phase','nextObserve',data::jsonb->'checkpoint'->'nextObserve','nextManage',data::jsonb->'checkpoint'->'nextManage','singlePass',data::jsonb->'checkpoint'->'singlePass','turn',data::jsonb->'checkpoint'->'queue'->'turn') ELSE NULL END)::text`;
export function statusSince(raw:string|null,now=Date.now()){
 const parsed=raw?Date.parse(raw):NaN;
 // Overlap covers a rank's subsequent policy/availability update at the same observedAt.
 return new Date(Math.max(now-15*60000,Math.min(now,Number.isFinite(parsed)?parsed:now)-120000)).toISOString();
}
export function mergeRanks(previous:any[],incoming:any[]){const items=new Map(previous.map(r=>[`${r.device}:${r.id}`,r]));for(const r of incoming){const k=`${r.device}:${r.id}`,old=items.get(k);if(!old||Date.parse(r.observedAt)>=Date.parse(old.observedAt))items.set(k,r);}return [...items.values()];}
export function mergeJobs(previous:any[],incoming:any[]){return incoming.map(j=>{const old=previous.find(p=>p.jobId===j.jobId&&p.group===j.group);return old?{...old,...j}:j;});}
export function mergeLogs(previous:any[],incoming:any[]){const items=new Map();for(const l of [...incoming,...previous]){const key=JSON.stringify([l.jobId,l.keywordId??l.keyword,l.time,l.before,l.after]);if(!items.has(key))items.set(key,l);}return [...items.values()].sort((a,b)=>Date.parse(b.time)-Date.parse(a.time)).slice(0,100);}

export function fullStatusRequired(raw:string|null,now=Date.now()){return !!raw&&(!Number.isFinite(Date.parse(raw))||Date.parse(raw)<now-15*60000||Date.parse(raw)>now+5000);}

export function rotationProgress(job:any){
 const cp=job?.checkpoint,total=job?.total??job?.ids?.length??0;
 if(cp?.singlePass&&Number.isInteger(cp.nextManage)){const turn=cp.turn??cp.queue?.turn??job.completed??cp.nextManage;return `이번 순회 ${cp.nextManage}/${total}개 · 재조회 ${Math.max(0,turn-cp.nextManage)}회`;}
 return `조회 ${job?.completed??0}회 · 대상 ${total}개`;
}
