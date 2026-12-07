import {tradingWindow} from '@/lib/trading-hours';
import {database} from '@/lib/db';
import {NOTEBOOK_TASK_ENDPOINT,validNotebookSignature} from '@/lib/notebook-transfer';
export const runtime='nodejs';
export async function POST(req:Request){
 // This protocol has an empty JSON body, so reject large/streamed input early.
 const reader=req.body?.getReader();if(!reader)return Response.json({error:'Body required'},{status:400});
 let body='';try{const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;body+=decoder.decode(value,{stream:true});if(body.length>16){await reader.cancel();return Response.json({error:'Body too large'},{status:413});}}}catch{return Response.json({error:'Body unavailable'},{status:400});}
 if(body!=='{}'||!validNotebookSignature(body,req.headers.get('x-notebook-timestamp'),req.headers.get('x-notebook-signature'),process.env.NOTEBOOK_COLLECTOR_SECRET,Date.now(),NOTEBOOK_TASK_ENDPOINT))return Response.json({error:'Invalid collector authentication'},{status:401});
 try{
  const db=database(),now=Date.now();
  await db.prepare('INSERT INTO bid_states(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').bind('notebook-collector',JSON.stringify({state:'online',updatedAt:new Date(now).toISOString()})).run();
  if(!tradingWindow(now).allowed)return Response.json({task:null,retryAfterMs:30000});
  // One snapshot replaces three sequential network round trips; never return
  // a task for a stopped/replaced job or an already stored observation.
  const row=await db.prepare("SELECT r.data,j.data::jsonb->>'jobId' AS job_id,j.data::jsonb->>'state' AS job_state,o.data::jsonb->>'requestId' AS result_request_id FROM bid_states r LEFT JOIN bid_states j ON j.id=r.data::jsonb->>'jobKey' LEFT JOIN bid_states o ON o.id='notebook-rank:'||(r.data::jsonb->>'device')||':'||(r.data::jsonb->>'keywordId') WHERE r.id='notebook-request'").first();
  const task=row?JSON.parse(row.data):null;
  if(!task||task.expiresAt<now)return Response.json({task:null,retryAfterMs:15000});
  if(task.jobKey&&(row.job_id!==task.jobId||row.job_state!=='running'))return Response.json({task:null,retryAfterMs:15000});
  if(row.result_request_id===task.requestId)return Response.json({task:null,retryAfterMs:task.jobKey?2000:15000});
  return Response.json({task:{requestId:task.requestId,keyword:task.keyword,expectedHost:task.expectedHost,device:task.device,expiresAt:task.expiresAt}},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'Notebook task unavailable'},{status:503});}
}
