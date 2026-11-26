// Read-only Windows notebook runner. No advertising API keys or database access.
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {notebookDiagnostic} from '../lib/notebook-diagnostic.ts';
import {normalizeAdHost} from '../lib/ad-sites.ts';
const [keyword,rawHost,device='PC',directory]=process.argv.slice(2);
const host=rawHost&&normalizeAdHost(rawHost);
if(!keyword?.trim()||keyword.length>100||!host||!['PC','MOBILE'].includes(device)){console.error('Usage: node scripts/notebook-rank-check.mjs "keyword" domain PC|MOBILE [output-directory]');process.exit(1);}
const output=resolve(directory??join(homedir(),'OlbarunRankResults',new Date().toISOString().replace(/[:.]/g,'-')+'-'+device));
await mkdir(output,{recursive:true});
const checker=fileURLToPath(new URL('./rank-check.mjs',import.meta.url));
let stdout,checkerExitCode=0;
try{({stdout}=await promisify(execFile)(process.execPath,[checker,keyword,host,device,'--capture','--notebook'],{env:{...process.env,OLBARUN_CAPTURE_DIR:output},timeout:180000,maxBuffer:2*1024*1024,windowsHide:true}));}
catch(error){stdout=error.stdout;checkerExitCode=Number.isInteger(error.code)?error.code:1;if(!stdout)stdout=JSON.stringify({keyword,expectedHost:host,device,status:'unknown',rank:null,error:'CHECKER_NO_RESULT: check browser installation and network connectivity',region:{verified:false},capturePaths:[]});}
let result;try{result=JSON.parse(stdout);}catch{throw Error('Invalid checker response; no ranking result accepted.');}
if(result.keyword!==keyword||result.expectedHost!==host||result.device!==device||result.region?.verified!==false)throw Error('Diagnostic identity/region verification mismatch');
const diagnostic=notebookDiagnostic(result,checkerExitCode);
await writeFile(join(output,'result.json'),JSON.stringify({...result,checkerExitCode,diagnostic},null,2),'utf8');
await writeFile(join(output,'summary.txt'),[keyword+' / '+host+' / '+device,diagnostic.observedAtKst,diagnostic.reason,'자동입찰 미연결 · 입찰가 변경 없음'].join('\n'),'utf8');
console.log(JSON.stringify({outputDirectory:output,resultFile:join(output,'result.json'),keyword,host,device,status:result.status,rank:result.rank,source:result.source??null,error:result.error??null,capturePaths:result.capturePaths,collectorEnvironment:result.collectorEnvironment,regionVerified:false,diagnostic,note:'READ ONLY: No bid changes and no automatic regional verification.'},null,2));
