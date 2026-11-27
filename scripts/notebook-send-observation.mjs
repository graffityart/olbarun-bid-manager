// Sends only a recent rank result; no Naver API or database credentials required.
import {readFile} from 'node:fs/promises';
import {notebookObservation,notebookSignature,NOTEBOOK_ENDPOINT} from '../lib/notebook-transfer.ts';
const args=process.argv.slice(2),path=args.find(a=>!a.startsWith('--'));
if(!path||args.some(a=>a.startsWith('--')&&a!=='--send'))throw Error('Usage: node scripts/notebook-send-observation.mjs result.json [--send]');
const result=JSON.parse(await readFile(path,'utf8'));
const observation=notebookObservation(result);
if(!args.includes('--send')){
 console.log(JSON.stringify({mode:'dry-run',observation,bidChanged:false},null,2));
}else{
 const secret=process.env.NOTEBOOK_COLLECTOR_SECRET;
 if(!secret||secret.length<32)throw Error('Dedicated notebook collector secret required');
 const url=new URL(process.env.NOTEBOOK_SERVER_URL??'https://olbarun-bid-manager.vercel.app');
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||url.hostname!=='olbarun-bid-manager.vercel.app')throw Error('Unexpected notebook server origin');
 url.pathname=NOTEBOOK_ENDPOINT;
 const body=JSON.stringify(observation),timestamp=String(Date.now());
 const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-Notebook-Timestamp':timestamp,'X-Notebook-Signature':notebookSignature(body,timestamp,secret)},body});
 if(!response.ok)throw Error(`Notebook result rejected (${response.status}); no automatic retry`);
 const receipt=await response.json();
 if(receipt.accepted!==true||receipt.mode!=='read-only'||receipt.bidChanged!==false||receipt.regionVerified!==false)throw Error('Unexpected server receipt');
 console.log(JSON.stringify(receipt,null,2));
}
