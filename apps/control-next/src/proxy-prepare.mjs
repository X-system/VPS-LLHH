import{readFile,writeFile,lstat,mkdtemp,chmod,rename,rm,unlink}from'node:fs/promises';
import{randomUUID,createHash}from'node:crypto';
import{join,resolve}from'node:path';
import{fileURLToPath}from'node:url';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
import{layout}from'../../../src/component.mjs';
const run=promisify(execFile);
export async function prepareProxy({base=layout.base,data=layout.data,manifest=new URL('../../../config/releases.json',import.meta.url),execute=run}={}){
 const status=async(state,message)=>{const temporary=join(data,'.proxy-environment-'+randomUUID());try{await writeFile(temporary,JSON.stringify({state,message,at:Date.now()}),{mode:0o644,flag:'wx'});await rename(temporary,join(data,'proxy-environment.json'));}finally{await unlink(temporary).catch(e=>{if(e.code!=='ENOENT')throw e;});}};
 const info=await lstat(base),dataInfo=await lstat(data);if(!info.isDirectory()||info.isSymbolicLink()||info.uid!==0||info.mode&0o022||!dataInfo.isDirectory()||dataInfo.isSymbolicLink())throw Error('代理组件目录不安全，未执行安装');
 let stage;
 try{
  const releases=JSON.parse(await readFile(manifest,'utf8'));
  for(const name of['xray','hysteria']){
   const target=join(base,name);let existing=false;try{const item=await lstat(target);if(item.isSymbolicLink()||!item.isFile()||item.uid!==0||item.mode&0o022)throw Error('代理组件文件权限不安全');existing=item.size>4&&(item.mode&0o111)!==0;}catch(e){if(e.code!=='ENOENT')throw e;}if(existing)continue;
   await status('preparing','正在准备代理运行组件');stage??=await mkdtemp(join(base,'.proxy-prepare-'));const item=releases[name],url=new URL(item.url);if(url.protocol!=='https:'||url.hostname!=='github.com'||url.username||url.password||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('代理组件下载配置不正确');
   const archive=join(stage,name+'.download');await execute('/usr/bin/curl',['--proto','=https','--tlsv1.2','-fsSL','--retry','1','--connect-timeout','15','--max-time','120','--max-filesize','134217728',item.url,'-o',archive],{timeout:270000,maxBuffer:1024*1024,windowsHide:true});if(createHash('sha256').update(await readFile(archive)).digest('hex')!==item.sha256)throw Error('代理组件校验失败');let binary=archive;if(name==='xray'){binary=join(stage,'xray');await execute('/usr/bin/python3',['-c',"import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);i=z.getinfo('xray');assert i.file_size<=134217728;f=open(sys.argv[2],'xb');f.write(z.read(i));f.close()",archive,binary],{timeout:30000,windowsHide:true});}if(!(await lstat(binary)).isFile()||(await lstat(binary)).isSymbolicLink())throw Error('代理组件格式不正确');await chmod(binary,0o755);await rename(binary,target);
  }
  try{
   const item=releases.mtproto;if(item){
    try{await execute('/usr/bin/python3',['-c','import cryptography'],{timeout:15000,windowsHide:true});}catch{await execute('/usr/bin/apt-get',['-o','DPkg::Lock::Timeout=180','update','-qq'],{timeout:240000,windowsHide:true});await execute('/usr/bin/apt-get',['-o','DPkg::Lock::Timeout=180','install','-y','--no-install-recommends','python3-cryptography'],{timeout:300000,env:{...process.env,DEBIAN_FRONTEND:'noninteractive'},windowsHide:true});}
    const target=join(base,'mtprotoproxy.py');let valid=false;try{const info=await lstat(target);valid=info.isFile()&&!info.isSymbolicLink()&&info.uid===0&&!(info.mode&0o022)&&createHash('sha256').update(await readFile(target)).digest('hex')===item.sha256;}catch{}
    if(!valid){if(item.url!=='https://raw.githubusercontent.com/alexbers/mtprotoproxy/'+item.version+'/mtprotoproxy.py'||!/^[a-f0-9]{40}$/.test(item.version)||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('MTProto组件配置不正确');stage??=await mkdtemp(join(base,'.proxy-prepare-'));const file=join(stage,'mtproto.download');await execute('/usr/bin/curl',['--proto','=https','--tlsv1.2','-fsSL','--retry','1','--connect-timeout','15','--max-time','90','--max-filesize','1048576',item.url,'-o',file],{timeout:200000,windowsHide:true});if(createHash('sha256').update(await readFile(file)).digest('hex')!==item.sha256)throw Error('MTProto组件校验失败');await chmod(file,0o644);await rename(file,target);}
    const temporary=join(data,'.mtproto-environment-'+randomUUID());await writeFile(temporary,JSON.stringify({state:'ready',at:Date.now()}),{flag:'wx',mode:0o644});await rename(temporary,join(data,'mtproto-environment.json'));
   }
  }catch{const temporary=join(data,'.mtproto-environment-'+randomUUID());await writeFile(temporary,JSON.stringify({state:'failed',at:Date.now(),message:'MTProto组件准备失败，请检查服务器网络后更新修复'}),{flag:'wx',mode:0o644});await rename(temporary,join(data,'mtproto-environment.json'));}
  await status('ready','代理运行环境已就绪');return{ready:true};
 }catch(error){await status('failed','代理运行组件准备失败，请检查服务器网络后重试');throw error;}finally{if(stage)await rm(stage,{recursive:true,force:true});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.platform!=='linux'||process.getuid()!==0||layout.component!=='controller')throw Error('代理运行环境只能由总控安装服务准备');
 try{await prepareProxy();}catch{console.error('代理运行组件准备失败，请检查服务器网络及服务日志');process.exitCode=1;}
}
