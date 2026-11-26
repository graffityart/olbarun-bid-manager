import {join} from 'node:path';
import {tmpdir} from 'node:os';
export function rankCapturePath(device,stage,directory=tmpdir()){
 if(!['PC','MOBILE'].includes(device)||!['main','failure',...Array.from({length:7},(_,i)=>`more-${i+1}`)].includes(stage))throw Error('Invalid capture target');
 return join(directory,`olbarun-rank-${device.toLowerCase()}-${stage}.png`);
}
