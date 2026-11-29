process.env.LLHH_HOST_LOCKED='1';
// Test-only virtual Linux filesystem and command adapter. No host services or
// accounts are touched. Every mutation stays below the parent's temporary root.
import fs from'node:fs';import child from'node:child_process';import{syncBuiltinESMExports}from'node:module';import{promisify}from'node:util';import{join,resolve,relative,isAbsolute,sep}from'node:path';
const root=resolve(process.env.LLHH_TEST_UNINSTALL_ROOT),original={...fs},promises={...fs.promises},calls=[],units=new Map([['vps-panel-web.service','active']]);
const map=path=>{const virtual=typeof path==='string'?path.replaceAll('\\','/'):path;return typeof virtual==='string'&&/^\/(etc|usr|var|run)(\/|$)/.test(virtual)?join(root,...virtual.slice(1).split('/')):path;};
function mutation(path){const actual=map(path);if(typeof actual!=='string')throw Error('Fixture rejected non-path mutation');const rel=relative(root,resolve(actual));if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('Fixture rejected mutation outside temporary root');return actual;}
const unmap=path=>{const value=path.replaceAll('\\','/'),prefix=root.replaceAll('\\','/');return value.startsWith(prefix+'/')?value.slice(prefix.length):path;};
for(const name of['readFile','lstat','readdir','stat'])fs.promises[name]=(...args)=>promises[name](map(args[0]),...args.slice(1));
fs.promises.realpath=async path=>unmap(await promises.realpath(map(path)));
for(const name of['rm','unlink','mkdir','writeFile','chmod','chown'])fs.promises[name]=(...args)=>promises[name](mutation(args[0]),...args.slice(1));
for(const name of['rename','copyFile','symlink'])fs.promises[name]=(from,to,...rest)=>promises[name](mutation(from),mutation(to),...rest);
for(const name of['readFileSync','lstatSync','existsSync'])fs[name]=(...args)=>original[name](map(args[0]),...args.slice(1));
for(const name of['writeFileSync','unlinkSync'])fs[name]=(...args)=>original[name](mutation(args[0]),...args.slice(1));fs.renameSync=(a,b)=>original.renameSync(mutation(a),mutation(b));
async function command(binary,args){calls.push([binary,args]);const error=code=>Object.assign(Error('fixture'),{code,stdout:''});
 if(binary.endsWith('/systemctl')){const action=args[0],unit=args[1];if(action==='is-active')throw error(3);if(action==='show')return{stdout:args.includes('--property=LoadState')?(units.has(unit)?'loaded':'not-found'):(units.get(unit)||'inactive')};if(action==='stop'){units.set(unit,'inactive');return{stdout:''};}if(['disable','daemon-reload'].includes(action))return{stdout:''};throw Error('Unexpected systemctl action '+action);}
 if(binary.endsWith('/ufw'))throw error('ENOENT');if(binary.endsWith('/nft'))throw error(1);
 if(binary.endsWith('/ip')){if(args[0]==='-j'&&args[1]==='rule')return{stdout:'[]'};if(args[0]==='rule'&&args[1]==='delete')throw error(2);throw Error('Unexpected ip action');}
 if(binary.endsWith('/id')){if(args[1]==='vps-panel')return{stdout:'12001\n'};throw error(1);}
 if(binary.endsWith('/userdel')){if(args[0]!=='vps-panel')throw Error('Unexpected account deletion');return{stdout:''};}
 if(binary.endsWith('/getent'))return{stdout:'vps-panel:x:12001:\n'};if(binary.endsWith('/groupdel'))return{stdout:''};throw Error('Unexpected command '+binary);
}
const exec=(binary,args,options,callback)=>{command(binary,args).then(r=>callback(null,r.stdout,r.stderr||''),callback);};exec[promisify.custom]=command;child.execFile=exec;
Object.defineProperty(process,'platform',{value:'linux'});process.getuid=()=>0;syncBuiltinESMExports();
process.on('exit',()=>original.writeFileSync(join(root,'commands.json'),JSON.stringify(calls)));
