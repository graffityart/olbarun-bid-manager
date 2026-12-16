// Notebook search agent: accepts authenticated server tasks; never calls the bid API.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {notebookSignature,notebookObservation,NOTEBOOK_ENDPOINT,NOTEBOOK_TASK_ENDPOINT} from '../lib/notebook-transfer.ts';
const serverUrl=new URL(process.env.NOTEBOOK_SERVER_URL??'https://olbarun-bid-manager-2.vercel.app');
if(serverUrl.protocol!=='https:'||serverUrl.username||serverUrl.password||serverUrl.pathname!=='/'||serverUrl.search||serverUrl.hash)throw Error('Invalid collector server URL');
const secret=process.env.NOTEBOOK_COLLECTOR_SECRET;
if(!secret||secret.length<32)throw Error('Collector configuration required');
const run=promisify(execFile),runner=fileURLToPath(new URL('./notebook-rank-check.mjs',import.meta.url));
let lastCompletedRequestId=null;
let stop=false;process.on('SIGTERM',()=>{stop=true});process.on('SIGINT',()=>{stop=true});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function request(endpoint,body){
 const timestamp=String(Date.now());
 const response=await fetch(new URL(endpoint,serverUrl),{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-Notebook-Timestamp':timestamp,'X-Notebook-Signature':notebookSignature(body,timestamp,secret,endpoint)},body});
 if(!response.ok){const error=new Error('Server rejected collector request: '+response.status);error.httpStatus=response.status;throw error;}
 return response.json();
}
console.log('Notebook agent online; waiting for server rank requests. No bid API access.');
while(!stop){
 let completed=false,retryAfterMs=15000;
 try{
  const {task,retryAfterMs:nextPoll}=await request(NOTEBOOK_TASK_ENDPOINT,'{}');
  if(Number.isInteger(nextPoll))retryAfterMs=Math.max(1000,Math.min(60000,nextPoll));
  if(task&&task.requestId===lastCompletedRequestId){if(process.argv.includes('--once'))break;await pause(1000);continue;}
  if(task){
   if(!/^[a-f0-9-]{36}$/.test(task.requestId)||typeof task.keyword!=='string'||task.keyword.length>100||typeof task.expectedHost!=='string'||!['PC','MOBILE'].includes(task.device)||task.expiresAt<=Date.now()||task.expiresAt>Date.now()+240000)throw Error('Invalid server task');
   const {stdout}=await run(process.execPath,[runner,task.keyword,task.expectedHost,task.device],{env:{...process.env,OLBARUN_CAPTURE_MODE:'errors'},timeout:180000,maxBuffer:2*1024*1024,windowsHide:true});
   const summary=JSON.parse(stdout),result=JSON.parse(await readFile(summary.resultFile,'utf8'));
   if(result.keyword!==task.keyword||result.expectedHost!==task.expectedHost||result.device!==task.device||Date.now()>task.expiresAt)throw Error('Task identity or deadline changed');
   const observation=notebookObservation({...result,requestId:task.requestId});
   const receipt=await request(NOTEBOOK_ENDPOINT,JSON.stringify(observation));
   if(receipt.accepted!==true||receipt.bidChanged!==false)throw Error('Unexpected server receipt');
   completed=true;lastCompletedRequestId=task.requestId;
   console.log(JSON.stringify({at:new Date().toISOString(),device:task.device,status:result.status,rank:result.rank,source:result.source,timings:result.timings??null,stored:true}));
  }
 }catch(error){if(error.httpStatus===409)retryAfterMs=1000;console.log(JSON.stringify({at:new Date().toISOString(),state:'waiting',message:/^Server rejected collector request: \d{3}$/.test(error.message)?error.message:'Collector task failed; no bid changes'}));}
 if(process.argv.includes('--once'))break;
 if(!stop)await pause(completed?1000:retryAfterMs);
}
