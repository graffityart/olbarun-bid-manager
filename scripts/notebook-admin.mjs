// Server-side inspection and a single read-only collector diagnostic. Never creates bid jobs.
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {siteForRow} from '../lib/ad-sites.ts';
const [mode='inspect',device='PC']=process.argv.slice(2);
if(!['inspect','diagnostic'].includes(mode)||!['PC','MOBILE'].includes(device))throw Error('Invalid diagnostic arguments');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});await db.connect();
try{
 const records=await db.query("SELECT id,data FROM bid_states WHERE id IN ('main','notebook-collector','notebook-request') OR id='auto' OR id LIKE 'auto-job:%'");
 const states=new Map(records.rows.map(r=>[r.id,JSON.parse(r.data)]));
 const jobs=records.rows.filter(r=>r.id==='auto'||r.id.startsWith('auto-job:')).map(r=>{const j=JSON.parse(r.data);return {key:r.id,state:j.state,device:j.device,count:j.ids?.length??0};});
 if(mode==='inspect'){
  const request=states.get('notebook-request'),result=request?await db.query('SELECT data FROM bid_states WHERE id=$1',[`notebook-rank:${request.device}:${request.keywordId}`]):{rows:[]};
  const o=result.rows[0]?JSON.parse(result.rows[0].data):null;
  console.log(JSON.stringify({jobs,collector:states.get('notebook-collector')??null,request:request?{device:request.device,completed:o?.requestId===request.requestId,rank:o?.rank??null,source:o?.source??null,status:o?.status??null}:null},null,2));
 }else{
  if(jobs.some(j=>['queued','running','stop_requested'].includes(j.state)))throw Error('Stop active jobs before diagnostic');
  const rows=states.get('main')?.rows?.filter(r=>r.keyword==='부산상가철거'&&siteForRow(r)==='lastwar.co.kr')??[];
  if(rows.length!==1)throw Error('Diagnostic keyword must match one saved row');
  const requestedAt=Date.now(),request={requestId:randomUUID(),keywordId:rows[0].id,keyword:rows[0].keyword,expectedHost:siteForRow(rows[0]),device,requestedAt,expiresAt:requestedAt+180000};
  await db.query('INSERT INTO bid_states(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=excluded.data',['notebook-request',JSON.stringify(request)]);
  console.log(JSON.stringify({diagnosticRequested:true,device,bidJobCreated:false}));
 }
}finally{await db.end();}
