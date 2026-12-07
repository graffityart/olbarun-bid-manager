import {withManagementLock} from '@/lib/db';
import {siteForRow} from '@/lib/ad-sites';
import {NOTEBOOK_MAX_BYTES,notebookObservation,validNotebookSignature,requestedNotebookObservation} from '@/lib/notebook-transfer';
export const runtime='nodejs';
export async function POST(req:Request){
 const secret=process.env.NOTEBOOK_COLLECTOR_SECRET;
 if(!secret||secret.length<32)return Response.json({error:'Notebook transfer disabled'},{status:503});
 const reader=req.body?.getReader();if(!reader)return Response.json({error:'Body required'},{status:400});
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>NOTEBOOK_MAX_BYTES){await reader.cancel();return Response.json({error:'Body too large'},{status:413});}chunks.push(value);}}catch{return Response.json({error:'Body unavailable'},{status:400});}
 const body=Buffer.concat(chunks).toString('utf8');
 if(!validNotebookSignature(body,req.headers.get('x-notebook-timestamp'),req.headers.get('x-notebook-signature'),secret))return Response.json({error:'Invalid collector authentication'},{status:401});
 let observation:ReturnType<typeof notebookObservation>;
 try{observation=notebookObservation(JSON.parse(body));}catch{return Response.json({error:'Invalid or stale observation'},{status:400});}
 try{return await withManagementLock(async db=>{
  const requestRow=observation.requestId?await db.prepare('SELECT data FROM bid_states WHERE id=?').bind('notebook-request').first():null;
  const request=requestRow?JSON.parse(requestRow.data):null;
  if(observation.requestId&&!requestedNotebookObservation(observation,request))return Response.json({error:'Expired or mismatched notebook request'},{status:409});
  // Transfer only matching candidate rows, not the full keyword catalogue.
  // Keep the exact-one/domain checks below and the existing transaction lock.
  const main=await db.prepare("SELECT jsonb_build_object('mode',data::jsonb->'mode','rows',COALESCE((SELECT jsonb_agg(e.value) FROM jsonb_array_elements(data::jsonb->'rows') e WHERE e.value->>'keyword'=? AND (?::text IS NULL OR e.value->>'id'=?)),'[]'::jsonb))::text AS data FROM bid_states WHERE id='main'").bind(observation.keyword,request?.keywordId??null,request?.keywordId??null).first();
  const state=main?JSON.parse(main.data):null;
  const matches=state?.mode==='live'&&Array.isArray(state.rows)?state.rows.filter((r:any)=>r.keyword===observation.keyword&&siteForRow(r)===observation.expectedHost&&(!request||r.id===request.keywordId)):[];
  if(matches.length!==1||typeof matches[0].id!=='string')return Response.json({error:'Keyword and advertising group must match exactly one saved row'},{status:409});
  const id=`notebook-rank:${observation.device}:${matches[0].id}`;
  const previous=await db.prepare('SELECT data FROM bid_states WHERE id=?').bind(id).first();
  if(previous&&Date.parse(JSON.parse(previous.data).observedAt)>=Date.parse(observation.observedAt))return Response.json({error:'Duplicate or older observation'},{status:409});
  await db.prepare('INSERT INTO bid_states(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').bind(id,JSON.stringify({...observation,id:matches[0].id})).run();
  return Response.json({accepted:true,mode:'read-only',bidChanged:false,regionVerified:false});
 });}catch{return Response.json({error:'Observation storage unavailable'},{status:503});}
}
