import {RANK_SCOPE,collectorConfigured} from '../lib/rank-scope.ts';
import {notebookRankReadiness} from '../lib/rank-freshness.ts';
import {reconcileCostBaseline} from '../lib/cost-baseline.ts';
import {requestedNotebookObservation} from '../lib/notebook-transfer.ts';
import {keywordAvailability} from '../lib/keyword-availability.ts';
import {tradingWindow,TRADING_SCHEDULE,openingOrder,openingDecision,dailyRunState,coverageRemainder,coverageOrder} from '../lib/trading-hours.ts';
import { searchAccessDenied, SearchAccessDenied } from '../lib/search-access.ts';
import { reflectionRemaining } from '../lib/reflection-wait.ts';
// Persistent VPS worker. No job is created here; only authenticated UI requests run.
import pg from 'pg';
import {randomUUID, createHmac} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {decryptCredentials} from '../lib/credentials.ts';
import {siteForRow} from '../lib/ad-sites.ts';
import {runPriorityRotation} from '../lib/priority-rotation.ts';
import {BID_POLICY} from '../lib/adaptive-bid.ts';
import {costDecision,costApplied} from '../lib/cost-policy.ts';
import {resumeSignature} from '../lib/resume-job.ts';
import {rankPipelines,searchDelay} from '../lib/shared-work.ts';
import {groupKey,assertGroupSelection} from '../lib/group-scope.ts';
import {makeAutoJob} from '../lib/auto-job.ts';
import {assertCostBid} from '../lib/auto-bid.ts';
if(!process.env.DATABASE_URL || !process.env.APP_PASSWORD || process.env.APP_PASSWORD.length<16) throw Error('DATABASE_URL and original APP_PASSWORD are required');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});
const db=await pool.connect(); // Advisory lock belongs to this exact persistent session.
const run=promisify(execFile), checker=fileURLToPath(new URL('./rank-check.mjs',import.meta.url));
let shutdown=false;
process.on('SIGINT',()=>{shutdown=true});process.on('SIGTERM',()=>{shutdown=true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const load=async id=>{const r=await db.query("SELECT (CASE WHEN id='auto' OR id LIKE 'auto-job:%' THEN (data::jsonb #- '{checkpoint,observations}') #- '{checkpoint,queue}' ELSE data::jsonb END)::text AS data FROM bid_states WHERE id=$1",[id]);return r.rows[0]?JSON.parse(r.rows[0].data):null};
const save=(id,value)=>db.query('INSERT INTO bid_states(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=excluded.data',[id,JSON.stringify(value)]);
const pipeline=rankPipelines();let lastHeartbeat=0;
const loadControl=async id=>{const r=await db.query("SELECT jsonb_build_object('jobId',data::jsonb->'jobId','state',data::jsonb->'state') AS data FROM bid_states WHERE id=$1",[id]);return r.rows[0]?.data??null;};
const loadManagedRow=async id=>{const r=await db.query("SELECT data::jsonb->>'mode' AS mode,e.value AS row FROM bid_states,jsonb_array_elements(data::jsonb->'rows') e WHERE bid_states.id='main' AND e.value->>'id'=$1",[id]);return r.rows[0]??null;};
const heartbeat=async()=>{const now=Date.now();if(!shutdown&&now-lastHeartbeat<5000)return;lastHeartbeat=now;await save('auto-worker',{rankSource:'WINDOWS_NOTEBOOK',rankScope:RANK_SCOPE,scheduleVersion:TRADING_SCHEDULE,policyVersion:BID_POLICY,priorityMode:true,resumeMode:true,multiGroup:true,lowestMode:true,strategy:'cost',state:shutdown?'stopping':'online',updatedAt:new Date().toISOString()});};
async function request(c,method,path,body){
 const ts=String(Date.now()), signature=createHmac('sha256',c.NAVER_SECRET_KEY).update(`${ts}.${method}.${path.split('?')[0]}`).digest('base64');
 const res=await fetch('https://api.searchad.naver.com'+path,{method,signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json','X-Timestamp':ts,'X-API-KEY':c.NAVER_API_KEY,'X-Customer':c.NAVER_CUSTOMER_ID,'X-Signature':signature},...(body?{body:JSON.stringify(body)}:{})});
 if(!res.ok) throw Error(`Naver API HTTP ${res.status}`);
 return res.json(); // A write timeout/invalid response is never retried.
}
async function execute(job,key){
 let stage="초기화",activeKeyword="",runDate=null;let carryIds=[];
 const update=async patch=>db.query("UPDATE bid_states SET data=(data::jsonb || $1::jsonb)::text WHERE id=$3 AND data::jsonb->>'jobId'=$2 AND data::jsonb->>'state' IN ('queued','running')",[JSON.stringify({...patch,updatedAt:new Date().toISOString()}),job.jobId,key]);
 const cancelled=async()=>{await heartbeat();const current=await loadControl(key);return shutdown||current?.jobId!==job.jobId||current.state!=='running'};
 const stopped=async()=>{const cancel=await cancelled();const time=tradingWindow(Date.now());return cancel||!time.allowed||time.dayKey!==runDate;};
 try{
  if(job.policyVersion!==BID_POLICY||job.scheduleVersion!==TRADING_SCHEDULE){await update({state:'failed',message:'입찰 규칙 업데이트 전 작업입니다. 처음부터 다시 실행하세요.'});return;}
  if(!collectorConfigured(process.env)){
   await update({state:'failed',stage:'노트북 연결',message:'전국 노출 순위 수집기 연결 설정 필요 · 금액 유지',errorCode:'COLLECTOR_UNCONFIGURED'});return;
  }
  await update({state:'running',message:'우선순위 조회 · 조회 직후 입찰'});
  const raw=await db.query("SELECT data FROM bid_states WHERE id='credentials'");
  if(!raw.rows.length)throw Error('저장된 네이버 연결 정보가 없습니다.');
  stage='연결 정보 복호화';
  const c=decryptCredentials(raw.rows[0].data);
  let cycle=0,resume=job.startMode==='resume'?job.checkpoint:null,priorityQueue=resume?.queue;
  const dailyKey='daily:'+key;
  while(!await cancelled()){
   const clock=tradingWindow(Date.now());
   if(!clock.allowed){
    await update({scheduleWaiting:true,nextStartAt:clock.nextStart,message:clock.waitingForExposure?'05:00 광고 노출 반영 대기 · 05:30 자동입찰 시작':'예약 대기 · 월~토 05:30~20:00 자동입찰'});
    await sleep(5000);continue;
   }
   if(runDate!==clock.dayKey){
    const currentRun=await load(key);
    carryIds=currentRun?.runDate&&currentRun.runDate!==clock.dayKey?coverageRemainder(currentRun.checkpoint):[];
    const daily=await load(dailyKey);const sameDay=daily?.date===clock.dayKey;
    const dailyState=dailyRunState(clock.dayKey,sameDay?(daily.completedRounds??0):0,job,resume);
    cycle=dailyState.cycle;resume=dailyState.resume;runDate=clock.dayKey;
    priorityQueue=resume?.queue;
   }
   const state=await load('main');makeAutoJob(state,job.ids,job.device,job.waitSeconds,job.jobId);assertGroupSelection(state.rows,job.ids,job.group);
   const rows=job.ids.map(id=>state.rows.find(r=>r.id===id));
   const byId=new Map(rows.map(r=>[r.id,r]));
   let unavailableCount=0;let completed=resume?.nextObserve??0;if(!resume)cycle++;
   const singlePass=cycle<=2;let order;
   if(singlePass&&!resume){const priorRanks=await db.query("SELECT jsonb_build_object('id',data::jsonb->'id','status',data::jsonb->'status','rank',data::jsonb->'rank','source',data::jsonb->'source')::text AS data FROM bid_states WHERE id LIKE $1 AND data::jsonb->>'id'=ANY($2::text[])",[`rank:${job.device}:%`,job.ids]);order=coverageOrder(rows,priorRanks.rows.map(r=>JSON.parse(r.data)),carryIds);carryIds=[];}
   await update({unavailableCount:0,lastUnavailable:null,runDate,scheduleWaiting:false,nextStartAt:null,cycle,completed,total:rows.length,message:singlePass?`당일 ${cycle}회차 · 목표 밖 우선 증액`:resume?'중지 지점에서 이어서 처리':'미달 우선 조회 · 조회 직후 입찰',nextCycleAt:null});
   const ports={
    singlePass,openingFastLane:true,openingNewPerRetry:6,order,queue:priorityQueue,resume:resume??undefined,checkpoint:async checkpoint=>{await db.query("UPDATE bid_states SET data=(data::jsonb || $1::jsonb)::text WHERE id=$3 AND data::jsonb->>'jobId'=$2 AND data::jsonb->>'state' IN ('running','stop_requested')",[JSON.stringify({checkpoint,resumeSignature:resumeSignature(state.rows,job)}),job.jobId,key]);},
    deferReflectionWait:true,now:()=>Date.now(),stopped,wait:async seconds=>{await heartbeat();await sleep(seconds*1000)},
    observe:async row=>{
     const change=await load(`bid-change:${row.id}`),policy=await load(`cost:${job.device}:${row.id}`);
     const changedAt=Math.max(change?.changedAt??0,policy?.changedAt??0);
     let remaining=reflectionRemaining(changedAt,Date.now(),job.waitSeconds);
     while(remaining>0){
      if(await stopped())return {rank:null,device:job.device,observedAt:Date.now()};
      await update({message:byId.get(row.id).keyword+` · 입찰 반영 잔여 ${remaining}초 대기`});
      await heartbeat();await sleep(Math.min(5,remaining)*1000);
      remaining=reflectionRemaining(changedAt,Date.now(),job.waitSeconds);
     }
     await heartbeat();const r=byId.get(row.id),host=siteForRow(r);let observation;
     const collector=await load('notebook-collector');
     observation=collector&&Date.now()-Date.parse(collector.updatedAt)<45000?await pipeline.search(async()=>{
      if(await stopped())return null;
      const requestedAt=Date.now(),request={requestId:randomUUID(),keywordId:r.id,keyword:r.keyword,expectedHost:host,device:job.device,requestedAt,expiresAt:requestedAt+180000,jobKey:key,jobId:job.jobId};
      await save('notebook-request',request);
      await update({message:r.keyword+' · 전국 노출 · 수집기 순위 응답 대기'});
      while(Date.now()<request.expiresAt){
       if(await stopped())return null;
       const o=await load(`notebook-rank:${job.device}:${r.id}`);
       if(requestedNotebookObservation(o,request,Date.now()))return {...o,notebookRequest:request};
       await sleep(2000);
      }
      return null;
     }):null;
     if(!observation)observation={status:'unknown',rank:null,observedAt:new Date().toISOString(),observedCount:0};
     const oldRank=await load(`rank:${job.device}:${r.id}`);
     await save(`rank:${job.device}:${r.id}`,{id:r.id,keyword:r.keyword,device:job.device,host,...observation,ads:undefined,optimization:oldRank?.optimization,availability:oldRank?.availability});
     completed++;await update({completed:Math.min(completed,rows.length),message:'순위 조회 · '+r.keyword});

     return {rank:observation.status==='visible'?observation.rank:null,source:observation.source,device:job.device,observedAt:Date.parse(observation.observedAt)};
    },
    manage:async(row,fresh)=>{
     const id=row.id,latest=await loadManagedRow(id);if(latest?.mode!=='live')throw Error('Settings changed');
     const r=latest.row,original=byId.get(id);activeKeyword=r?.keyword??id;stage='감액 설정 검증';
     if(!r||r.target!==original.target||r.max!==original.max||r.min!==original.min||groupKey(r)!==groupKey(original)||r.keyword!==original.keyword)throw Error('Settings changed');
     const key=`cost:${job.device}:${id}`,previous=await load(key),observation=await load(`rank:${job.device}:${id}`);
     let availabilityChecked=false;
     const display=async(policy,reason)=>{
      await save(key,policy);
      await save(`rank:${job.device}:${id}`,{...observation,availability:availabilityChecked?null:observation?.availability,optimization:{status:reason,goodBid:policy.goodBid??null,pending:policy.pending??null,cooldownUntil:policy.cooldownUntil,changedAt:policy.changedAt}});
      await update({message:r.keyword+' · '+reason});
     };
     const expiredHold=async()=>{
      await save(`rank:${job.device}:${id}`,{...observation,optimization:{...observation?.optimization,status:'순위 유효시간 초과 · 금액 유지 · 재조회 예약'}});
      await update({message:r.keyword+' · 순위 유효시간 초과 · 금액 유지 · 다음 키워드 계속'});
      return {changed:false,status:'unknown',bid:r.bid,retrySoon:true};
     };
     if(!fresh.rank){if(previous)await display({...previous,stable:0},'순위 미확인 · 금액 유지');return {changed:false,status:'unknown',bid:r.bid};}
     stage='네이버 현재 금액 조회';
     const kw=await request(c,'GET',`/ncc/keywords/${encodeURIComponent(id)}`);
     const group=await request(c,'GET',`/ncc/adgroups/${encodeURIComponent(kw.nccAdgroupId)}`);
     const availability=keywordAvailability(r,kw,group,Date.now());const actual=kw.useGroupBidAmt?group.bidAmt:kw.bidAmt;
     if(!availability.eligible){
      // Do not change appliedBid/pending: an unconfirmed previous bid must
      // remain blocked even when this keyword later becomes eligible.
      if(previous)await save(key,{...previous,stable:0});
      await save(`rank:${job.device}:${id}`,{...observation,availability,optimization:{...observation?.optimization,status:'입찰 보류 · '+availability.reason}});
      await update({unavailableCount:++unavailableCount,lastUnavailable:{keyword:r.keyword,...availability},message:r.keyword+' · 입찰 보류 · '+availability.reason+' · 다음 키워드 계속'});
      return {changed:false,status:'ineligible',bid:actual};
     }
     availabilityChecked=true;
     if(observation?.availability)await save(`rank:${job.device}:${id}`,{...observation,availability:null});
     if(r.bid!==actual||previous?.appliedBid!==undefined&&previous.appliedBid!==actual){
      const attempt=await db.query("SELECT EXISTS(SELECT 1 FROM bid_states WHERE id LIKE 'bid-attempt:%' AND data::jsonb->>'keywordId'=$1 AND data::jsonb->>'state'='pending') AS pending",[id]);
      const baseline=reconcileCostBaseline(previous,actual,Date.now(),attempt.rows[0].pending);
      await db.query("UPDATE bid_states SET data=jsonb_set(data::jsonb,ARRAY['rows',x.idx::text,'bid'],$1::jsonb)::text FROM (SELECT (ordinality-1) idx FROM bid_states,jsonb_array_elements(data::jsonb->'rows') WITH ORDINALITY e WHERE id='main' AND e.value->>'id'=$2) x WHERE bid_states.id='main'",[JSON.stringify(actual),id]);
      const reason=baseline.blocked?'미확정 입찰·감액 기록 확인 필요 · 금액 유지':'실제 금액 동기화 · 반영 대기 후 우선 재조회';
      if(baseline.state)await display(baseline.state,reason);else await update({message:r.keyword+' · '+reason});
      return {changed:false,status:baseline.blocked?'unknown':'monitoring',bid:actual,retrySoon:!baseline.blocked};
     }
     if(notebookRankReadiness(observation,observation?.notebookRequest,Date.now())==='expired')return expiredHold();
     const decision=openingDecision(costDecision({bid:actual,min:r.min??70,max:r.max,target:r.target,rank:fresh.rank,source:observation?.source??null,device:job.device,group:groupKey(r),observedAt:fresh.observedAt,now:Date.now(),waitSeconds:job.waitSeconds,stableChecks:2,exactRank:!!job.lowestRank,reductionAmount:10},previous),actual,cycle);
     if(decision.action==='hold'||(job.strategy!=='cost'&&decision.action==='reduce')){await display(decision.state,job.strategy!=='cost'&&decision.action==='reduce'?'목표 이내 · 금액 유지':decision.reason);return {changed:false,status:'monitoring',bid:actual};}
     if(observation?.source==='MORE'){
      const creatives=await request(c,'GET',`/ncc/ads?nccAdgroupId=${encodeURIComponent(kw.nccAdgroupId)}`);
      if(!Array.isArray(creatives)||!creatives.some(ad=>ad.nccAdId===observation.adId&&ad.nccAdgroupId===kw.nccAdgroupId))throw Error('Naver keyword/group identity changed');
     }
     stage='증감액 안전 검증';
     const validatedAt=Date.now();
     if(notebookRankReadiness(observation,observation.notebookRequest,validatedAt)==='expired')return expiredHold();
     if(!requestedNotebookObservation(observation,observation.notebookRequest,validatedAt))throw Error('Rank is not fresh or outside target');
     assertCostBid(r,original,kw,group,actual,decision.next,observation,job.device,validatedAt,decision.action);
     const attempt={id:randomUUID(),jobId:job.jobId,keywordId:id,keyword:r.keyword,before:actual,after:decision.next,action:decision.action,state:'pending',time:new Date().toISOString()};
     if(await stopped())return {changed:false,stopped:true,status:'stopped',bid:actual};
     // Persist the expected amount before PUT. An ambiguous result stays blocked
     // across restarts/new jobs until this exact amount is confirmed externally.
     const blocked=costApplied(decision.state,decision.action,actual,decision.next,Date.now());
     await save('bid-attempt:'+attempt.id,attempt);await save(key,blocked);
     if(await stopped()){await save(key,previous??decision.state);await save('bid-attempt:'+attempt.id,{...attempt,state:'cancelled'});return {changed:false,stopped:true,status:'stopped',bid:actual};}
     stage='네이버 증감액 적용';
     if(await stopped()){await save(key,previous??decision.state);await save('bid-attempt:'+attempt.id,{...attempt,state:'cancelled'});return {changed:false,stopped:true,status:'stopped',bid:actual};}
     // Database and stop checks can also consume the last seconds of freshness.
     // No PUT has happened: cancel our intent and restore the exact prior policy.
     const writeCheckedAt=Date.now();
     if(notebookRankReadiness(observation,observation.notebookRequest,writeCheckedAt)==='expired'){
      await save(key,previous??decision.state);
      await save('bid-attempt:'+attempt.id,{...attempt,state:'cancelled',reason:'rank_expired_before_put'});
      return expiredHold();
     }
     if(!requestedNotebookObservation(observation,observation.notebookRequest,writeCheckedAt))throw Error('Rank is not fresh or outside target');
     assertCostBid(r,original,kw,group,actual,decision.next,observation,job.device,writeCheckedAt,decision.action);
     await request(c,'PUT','/ncc/keywords?fields=bidAmt',[{...kw,bidAmt:decision.next,useGroupBidAmt:false}]);
     const confirmed=await request(c,'GET',`/ncc/keywords/${encodeURIComponent(id)}`);
     if(confirmed.bidAmt!==decision.next||confirmed.useGroupBidAmt)throw Error('Settings changed');
     const applied=costApplied(decision.state,decision.action,actual,decision.next,Date.now());
     await display(applied,decision.action==='reduce'?'감액 시험 · 반영 확인 대기':decision.action==='restore'?'이전 금액 복구 · 순위 재확인':`${decision.next-actual}원 증액 · 반영 확인 대기`);
     await db.query("UPDATE bid_states SET data=jsonb_set(data::jsonb,ARRAY['rows',x.idx::text,'bid'],$1::jsonb)::text FROM (SELECT (ordinality-1) idx FROM bid_states,jsonb_array_elements(data::jsonb->'rows') WITH ORDINALITY e WHERE id='main' AND e.value->>'id'=$2) x WHERE bid_states.id='main'",[JSON.stringify(decision.next),id]);
     const log={group:job.group,groupName:r.group,campaignName:r.campaignName,keyword:r.keyword,keywordId:id,before:actual,after:decision.next,time:new Date().toISOString(),kind:decision.action==='reduce'?'자동감액':decision.action==='restore'?'순위복구':'자동입찰',device:job.device,source:observation.source,jobId:job.jobId};
     await db.query('INSERT INTO bid_logs(id,data,created) VALUES($1,$2,$3)',[attempt.id,JSON.stringify(log),log.time]);
     await save('bid-attempt:'+attempt.id,{...attempt,state:'confirmed'});
     return {changed:true,bid:decision.next,status:decision.action==='reduce'?'reduced':decision.action==='restore'?'restored':'increased'};
    },
    apply:async()=>{throw Error('Legacy bid path is disabled');},
    event:async e=>{if(['increased','reduced','restored'].includes(e.status)&&e.id)await save(`bid-change:${e.id}`,{changedAt:Date.now()});if(['monitoring','ineligible'].includes(e.status)){await update({lastEvent:e});return;}await update({message:e.status==='waiting'?`입찰 반영 ${job.waitSeconds}초 대기`:e.status==='unknown'?'순위 미확인 · 금액 유지':e.status==='reached'?'목표 이내 · 금액 유지':e.status==='capped'?'최대 입찰가 · 금액 유지':e.status==='increased'?'단계별 증액 적용':e.status==='reduced'?'감액 적용 · 순위 재확인':e.status==='restored'?'이전 금액 복구':e.status==='monitoring'?'목표 순위·절감 상태 감시 중':'중지 확인',lastEvent:e});},
   };
   const manage=ports.manage;
   if(manage)ports.manage=async(row,fresh)=>{
    // Acquire a fresh observation before entering the write queue; do not hold
    // the queue while waiting for a keyword's reflection window.
    if(Date.now()-fresh.observedAt>60000)fresh=await ports.observe(row);
    return pipeline.write(async()=>{
     if(await stopped())return {changed:false,stopped:true,status:'stopped',bid:row.bid};
     if(Date.now()-fresh.observedAt>60000)return {changed:false,status:'unknown',bid:row.bid,retrySoon:true};
     return manage(row,fresh);
    });
   };
   const result=await runPriorityRotation(rows,job.device,job.waitSeconds,ports);priorityQueue=result.queue;resume=null;
   if(result.stopped){if(await cancelled())break;resume=null;priorityQueue=undefined;continue;}
   await save(dailyKey,{date:runDate,completedRounds:cycle,updatedAt:new Date().toISOString()});

  }
 }catch(error){
  // Only explicitly whitelisted errors are shown; never persist raw network/credential errors.
  const detail=/^(Naver API HTTP \d{3}|Naver effective bid differs: saved=\d+, actual=\d+|Naver keyword\/group identity changed|Naver keyword or group is paused|Naver keyword or group is not eligible|Settings changed|Rank is not fresh or outside target)$/.test(error.message)?error.message:'상세 점검 필요';
  const message=error.name==='SearchAccessDenied'?'네이버 검색 접근 거부(403) · 재확인 실패로 자동입찰 종료 · 금액 유지':`${activeKeyword?activeKeyword+' · ':''}${stage} 실패: ${detail}`;
  console.error(message);await update({state:'failed',stage,message,errorCode:detail});
 }
 const current=await loadControl(key);
 if(current?.jobId===job.jobId&&['running','stop_requested'].includes(current.state)) await db.query("UPDATE bid_states SET data=(data::jsonb || $1::jsonb)::text WHERE id=$3 AND data::jsonb->>'jobId'=$2",[JSON.stringify({state:'stopped',message:'자동입찰 중지',updatedAt:new Date().toISOString()}),job.jobId,key]);
}
try{
 const lock=await db.query('SELECT pg_try_advisory_lock(704031027) AS locked');
 if(!lock.rows[0].locked)throw Error('Another bid worker is already running');
 // Crash recovery never resumes an uncertain write or old job automatically.
 await db.query("UPDATE bid_states SET data=(data::jsonb || '{\"state\":\"interrupted\",\"message\":\"VPS 재시작으로 중지 · 네이버 확인 후 재실행\"}'::jsonb)::text WHERE (id='auto' OR id LIKE 'auto-job:%') AND data::jsonb->>'state' IN ('running','stop_requested')");
 console.log('Bid worker online; waiting for an authenticated run request.');
 const tasks=new Map();
 while(!shutdown){
  await heartbeat();
  const records=await db.query("SELECT id,(CASE WHEN data::jsonb->>'state'='queued' THEN data::jsonb ELSE jsonb_build_object('jobId',data::jsonb->'jobId','state',data::jsonb->'state') END)::text AS data FROM bid_states WHERE id='auto' OR id LIKE 'auto-job:%' ORDER BY id");
  for(const record of records.rows){
   const job=JSON.parse(record.data),key=record.id;
   if(job.state==='queued'&&!tasks.has(key)){
    const task=execute(job,key).catch(()=>console.error('Group worker failed; inspect job status')).finally(()=>tasks.delete(key));tasks.set(key,task);
   }else if(job.state==='stop_requested'&&!tasks.has(key))await db.query("UPDATE bid_states SET data=(data::jsonb || '{\"state\":\"stopped\",\"message\":\"자동입찰 중지\"}'::jsonb)::text WHERE id=$1 AND data::jsonb->>'jobId'=$2 AND data::jsonb->>'state'='stop_requested'",[key,job.jobId]);
  }
  await sleep(5000);
 }
 await Promise.allSettled([...tasks.values()]);
 await save('auto-worker',{state:'offline',updatedAt:new Date().toISOString()});
}finally{await db.query('SELECT pg_advisory_unlock(704031027)').catch(()=>{});db.release();await pool.end();}
