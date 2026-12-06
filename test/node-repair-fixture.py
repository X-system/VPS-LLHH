"""Exercise the actual replacement and rollback with a real Node module dependency."""
import pathlib,tempfile,subprocess,shutil,os,json,tarfile,hashlib,io,sys
root=pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='node-repair-') as temporary:
 p=pathlib.Path(temporary);base=p/'node';app=base/'app';binary=p/'bin';binary.mkdir();(base/'runtime/bin').mkdir(parents=True)
 (base/'runtime/bin/node').symlink_to(sys.argv[1] if len(sys.argv)>1 else shutil.which('node'))
 (app/'node_modules/fixture-dependency').mkdir(parents=True)
 (app/'node_modules/fixture-dependency/package.json').write_text('{"type":"module","exports":"./index.js"}')
 (app/'node_modules/fixture-dependency/index.js').write_text('export const ok=true;')
 (app/'package-lock.json').write_text('{}');(app/'old-marker').write_text('unchanged')
 id_command=binary/'id';id_command.write_text('#!/bin/sh\necho 0\n');id_command.chmod(0o755)
 log=p/'calls';log.write_text('');controller=p/'controller';controller.mkdir();(controller/'sentinel').write_text('keep')
 systemctl=binary/'systemctl';systemctl.write_text('#!/bin/bash\necho "$@" >>"'+str(log)+'"\nexit 0\n');systemctl.chmod(0o755)
 repair=(root/'apps/control-next/repair-node.sh').read_text().replace('base=/usr/local/lib/vps-panel','base='+str(base)).replace('/usr/local/bin/llhh',str(p/'llhh'))
 script=p/'repair.sh';script.write_text(repair)
 env={**os.environ,'PATH':str(binary)+':'+os.environ['PATH']}
 def bundle(broken=False,fail=False):
  files={'package.json':b'{"type":"module"}','package-lock.json':b'{}','config/llhh':b'#!/bin/bash\nexit 0\n','apps/control-next/src/node.mjs':b"import{ok}from'fixture-dependency';if(!ok)throw Error();",'apps/control-next/src/maintenance.mjs':b'export const ready=true;','apps/control-next/ssh-menu.sh':b'#!/bin/bash\nexit 0\n'}
  if broken:files['apps/control-next/src/node.mjs']=b"import'missing-package';"
  files['apps/control-next/install-node.sh']=(('#!/bin/bash\nexit 9\n')if fail else '#!/bin/bash\n"'+str(base/'runtime/bin/node')+'" "'+str(app/'apps/control-next/src/node.mjs')+'"\n').encode()
  files['release-manifest.json']=json.dumps({'generation':'next','files':{k:hashlib.sha256(v).hexdigest()for k,v in files.items()}}).encode()
  archive=p/'update.tar.gz'
  with tarfile.open(archive,'w:gz') as t:
   for name,data in files.items():
    info=tarfile.TarInfo(name);info.size=len(data);info.mode=0o755 if name.endswith('.sh')else 0o644;t.addfile(info,io.BytesIO(data))
  checksum=p/'checksum';checksum.write_text(hashlib.sha256(archive.read_bytes()).hexdigest())
  log.write_text('');return subprocess.run(['bash',str(script),str(archive),str(checksum)],text=True,capture_output=True,env=env,timeout=10)
 r=bundle();assert r.returncode==0,(r.stdout,r.stderr);assert (app/'node_modules/fixture-dependency/index.js').exists();assert not(app/'old-marker').exists()
 r=bundle(broken=True);assert r.returncode!=0;assert 'stop ' not in log.read_text();assert 'missing-package' not in (app/'apps/control-next/src/node.mjs').read_text()
 r=bundle(fail=True);assert r.returncode!=0;assert 'exit 9' not in (app/'apps/control-next/install-node.sh').read_text();assert (app/'node_modules/fixture-dependency/index.js').exists();assert 'start vps-panel-worker.service' in log.read_text()
 (app/'config/llhh').unlink()
 r=bundle(fail=True);assert r.returncode!=0;assert 'start vps-panel-worker.service' in log.read_text();assert '后台恢复仍会继续' in r.stderr
 assert (controller/'sentinel').read_text()=='keep'
 print(json.dumps({'dependencies':True,'preflight':True,'rollback':True,'isolated':True}))
