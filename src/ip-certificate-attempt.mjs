import{execFile}from'node:child_process';import{promisify}from'node:util';
const execute=promisify(execFile);
export async function boundedIpAttempt({script,cleanup,timeout=60000,runner=execute}){
 if(!Number.isInteger(timeout)||timeout<1||timeout>60000)throw Error('IP证书申请时限错误');
 try{return await runner(process.execPath,[script,'--attempt'],{timeout,killSignal:'SIGKILL',maxBuffer:65536,windowsHide:true});}
 catch(e){throw Error(e.killed?'申请超过60秒，本次自动跳过':String(e.stderr||e.message).slice(0,700));}
 finally{await cleanup();}
}
