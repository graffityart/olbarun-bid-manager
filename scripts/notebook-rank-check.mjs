// Read-only Windows notebook runner. No advertising API keys or database access.
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {normalizeAdHost} from '../lib/ad-sites.ts';
const [keyword,rawHost,device='PC',directory]=process.argv.slice(2);
const host=rawHost&&normalizeAdHost(rawHost);
if(!keyword?.trim()||keyword.length>100||!host||!['PC','MOBILE'].includes(device)){console.error('Usage: node scripts/notebook-rank-check.mjs "keyword" domain PC|MOBILE [output-directory]');process.exit(1);}
const output=resolve(directory??join(homedir(),'OlbarunRankResults',new Date().toISOString().replace(/[:.]/g,'-')+'-'+device));
await mkdir(output,{recursive:true});
const checker=fileURLToPath(new URL('./rank-check.mjs',import.meta.url));
let stdout,checkerExitCode=0;
try{({stdout}=await promisify(execFile)(process.execPath,[checker,keyword,host,device,'--capture','--notebook'],{env:{...process.env,OLBARUN_CAPTURE_DIR:output},timeout:180000,maxBuffer:2*1024*1024,windowsHide:true}));}
catch(error){stdout=error.stdout;checkerExitCode=Number.isInteger(error.code)?error.code:1;if(!stdout)throw Error('Read-only checker did not return a result. Check browser installation and network connectivity.');}
let result;try{result=JSON.parse(stdout);}catch{throw Error('Invalid checker response; no ranking result accepted.');}
if(result.keyword!==keyword||result.expectedHost!==host||result.device!==device||result.region?.verified!==false)throw Error('Diagnostic identity/region verification mismatch');
await writeFile(join(output,'result.json'),JSON.stringify({...result,checkerExitCode},null,2),'utf8');
console.log(JSON.stringify({outputDirectory:output,resultFile:join(output,'result.json'),keyword,host,device,status:result.status,rank:result.rank,source:result.source??null,error:result.error??null,capturePaths:result.capturePaths,collectorEnvironment:result.collectorEnvironment,regionVerified:false,note:'READ ONLY: No bid changes and no automatic regional verification.'},null,2));
