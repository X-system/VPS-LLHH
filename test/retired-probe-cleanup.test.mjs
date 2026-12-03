import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {removeBrowserProbe,browserProbeArtifacts} from '../src/retired-probe-cleanup.mjs';
function fixture({uid=901,registered=901,marker=true,link=false}={}){
 const calls=[],removed=[],files=new Map();const {base,units,runtime}=browserProbeArtifacts;
 files.set(base,{directory:true,link});for(const path of runtime)files.set(path,{directory:true});
 if(marker)files.set(base+'/ownership.json',{text:JSON.stringify({format:'llhh-browser-probe-v1',uid:registered,gid:902})});
 for(const unit of units)files.set('/etc/systemd/system/'+unit,{text:unit.endsWith('.socket')?'ListenStream=/run/llhh-browser-probe/probe.sock':base+'/src/browser-probe-service.mjs'});
 const missing=()=>Object.assign(Error('missing'),{code:'ENOENT'});
 const fs={lstat:async p=>{const f=files.get(p);if(!f)throw missing();return{isDirectory:()=>!!f.directory,isFile:()=>!f.directory,isSymbolicLink:()=>!!f.link};},realpath:async p=>p,readFile:async p=>{if(!files.has(p))throw missing();return files.get(p).text;},unlink:async p=>{removed.push(p);files.delete(p);},rm:async p=>{removed.push(p);files.delete(p);}};
 const run=async(binary,args)=>{calls.push([binary,args]);if(binary.endsWith('/systemctl')&&args[0]==='show')return{stdout:args.includes('--property=LoadState')?'loaded':'inactive'};if(binary.endsWith('/id'))return{stdout:String(uid)};if(binary.endsWith('/getent'))return{stdout:'vps-panel-probe:x:902:'};return{stdout:''};};
 return{fs,run,calls,removed,files};
}
test('node uninstall removes only owned browser artifacts and identity, never packages or controller',async()=>{
 const f=fixture();assert.deepEqual(await removeBrowserProbe(f),{removed:true});
 assert.ok(f.removed.includes(browserProbeArtifacts.base));
 assert.ok(f.calls.some(([b,a])=>b.endsWith('/userdel')&&a[0]==='vps-panel-probe'));
 assert.ok(f.calls.some(([b,a])=>b.endsWith('/groupdel')&&a[0]==='vps-panel-probe'));
 assert.equal(f.calls.some(([b,a])=>/apt|dpkg/.test(b)||a.some(x=>x.includes('llhh-controller'))),false);
 assert.ok(f.calls.findIndex(([,a])=>a[0]==='stop')<f.calls.findIndex(([b])=>b.endsWith('/userdel')));
});
test('controller uninstall leaves node browser component untouched',async()=>{
 const f=fixture();assert.deepEqual(await removeBrowserProbe({...f,component:'controller'}),{removed:false});assert.equal(f.calls.length,0);assert.equal(f.removed.length,0);
});
test('unknown installation, symlink and changed identity are not deleted',async()=>{
 for(const options of [{marker:false},{link:true},{uid:999}]){const f=fixture(options);await assert.rejects(removeBrowserProbe(f));assert.equal(f.removed.includes(browserProbeArtifacts.base),false);assert.equal(f.calls.some(([b])=>b.endsWith('/userdel')),false);}
});
test('incomplete installation without units still removes registered browser account and directory',async()=>{
 const f=fixture();for(const unit of browserProbeArtifacts.units)f.files.delete('/etc/systemd/system/'+unit);
 const run=async(b,a)=>b.endsWith('/systemctl')&&a[0]==='show'?{stdout:'not-found'}:f.run(b,a);
 await removeBrowserProbe({...f,run});assert.ok(f.removed.includes(browserProbeArtifacts.base));
});
test('fresh installation and updates only clean retired probes without installing a browser',async()=>{
 const install=await readFile(new URL('../install.sh',import.meta.url),'utf8');
 const update=await readFile(new URL('../src/update-runner.mjs',import.meta.url),'utf8');
 assert.match(install,/retired-probe-cleanup.mjs/);assert.match(update,/retired-probe-cleanup.mjs/);
 assert.match(update,/if\(!isController&&mode==='--update'\)/);
 assert.doesNotMatch(install+update,/install-browser-probe|playwright|Chromium|enable.*browser-probe/);
});
test('first upgrade from old updater starts node-only fixed cleanup before web',async()=>{
 const {serviceUnits}=await import('../src/service-units.mjs');
 const units=serviceUnits(),web=units['vps-panel-web.service'],cleanup=units['vps-panel-retired-probe-cleanup.service'];
 assert.match(web,/After=.*vps-panel-retired-probe-cleanup.service/);
 assert.match(web,/Wants=.*vps-panel-retired-probe-cleanup.service/);
 assert.match(cleanup,/ExecStart=\/usr\/local\/lib\/vps-panel\/runtime\/bin\/node \/usr\/local\/lib\/vps-panel\/app\/src\/retired-probe-cleanup.mjs/);
 assert.match(cleanup,/Type=oneshot/);assert.match(cleanup,/RemainAfterExit=yes/);
 assert.doesNotMatch(cleanup,/apt|chromium|browser-probe-service/);
 const source=await readFile(new URL('../src/update-runner.mjs',import.meta.url),'utf8');
 assert.match(source,/async function generateUnits/);
 assert.match(source,/await command\(node,\['--input-type=module','-e'/);
});
