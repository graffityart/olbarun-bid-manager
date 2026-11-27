import {createHmac,timingSafeEqual} from 'node:crypto';
export const NOTEBOOK_TASK_ENDPOINT='/api/notebook/task';
export const NOTEBOOK_ENDPOINT='/api/notebook/observation';
export const NOTEBOOK_MAX_BYTES=32768;
export function notebookSignature(body:string,timestamp:string,secret:string,endpoint=NOTEBOOK_ENDPOINT){
 return createHmac('sha256',secret).update(`POST\n${endpoint}\n${timestamp}\n${body}`).digest('hex');
}
export function validNotebookSignature(body:string,timestamp:string|null,signature:string|null,secret:string|undefined,now=Date.now(),endpoint=NOTEBOOK_ENDPOINT){
 if(!secret||secret.length<32||!timestamp||!/^\d{13}$/.test(timestamp)||!signature||! /^[a-f0-9]{64}$/.test(signature)||Buffer.byteLength(body)>NOTEBOOK_MAX_BYTES)return false;
 const time=Number(timestamp);if(time>now+5000||now-time>60000)return false;
 return timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(notebookSignature(body,timestamp,secret,endpoint),'hex'));
}
export function notebookObservation(input:any,now=Date.now()){
 if(!input||input.collectorEnvironment!=='WINDOWS_NOTEBOOK'||!['PC','MOBILE'].includes(input.device)||typeof input.keyword!=='string'||!input.keyword.trim()||input.keyword.length>100||typeof input.expectedHost!=='string'||input.expectedHost.length>253)throw Error('Invalid notebook observation');
 const observed=Date.parse(input.observedAt);if(!Number.isFinite(observed)||observed>now+5000||now-observed>60000)throw Error('Stale notebook observation');
 if(!['visible','not_in_observed_list','unknown'].includes(input.status))throw Error('Invalid observation status');
 if(input.status==='visible'&&(!Number.isInteger(input.rank)||input.rank<1||input.rank>100||!['MAIN','MORE'].includes(input.source)))throw Error('Invalid visible rank');
 if(input.status!=='visible'&&input.rank!==null)throw Error('Unexpected rank');
 if(input.status==='visible'&&!/^nad-[\w-]+$/.test(input.adId??''))throw Error('Missing ad identity');
 // Never accept caller-supplied regional verification or transfer screenshots/secrets.
 if(input.requestId!==undefined&&!/^[a-f0-9-]{36}$/.test(input.requestId))throw Error('Invalid request identity');
 return {requestId:input.requestId??null,keyword:input.keyword,expectedHost:input.expectedHost,device:input.device,status:input.status,rank:input.rank,source:input.status==='visible'?input.source:null,adId:input.status==='visible'?input.adId:null,observedAt:new Date(observed).toISOString(),collectorEnvironment:'WINDOWS_NOTEBOOK',mode:'read-only',region:{code:'KR-26',verified:false,verificationMethod:'none',reason:'Notebook observation requires regional review'},receivedAt:new Date(now).toISOString()};
}

export function requestedNotebookObservation(o:any,request:any,now=Date.now()){
 if(!o||!request||o.collectorEnvironment!=='WINDOWS_NOTEBOOK'||o.requestId!==request.requestId||o.keyword!==request.keyword||o.expectedHost!==request.expectedHost||o.device!==request.device||now>request.expiresAt)return false;
 const observed=Date.parse(o.observedAt);
 return Number.isFinite(observed)&&observed>=request.requestedAt&&observed<=now&&now-observed<=60000;
}
