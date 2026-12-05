"""Execute the real shell menu; replace only system services and installed paths."""
import pathlib,tempfile,subprocess,os,json
root=pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='node-menu-') as temporary:
 p=pathlib.Path(temporary);binary=p/'bin';binary.mkdir();base=p/'node';(base/'runtime/bin').mkdir(parents=True);(base/'app/apps/control-next').mkdir(parents=True)
 log=p/'calls'
 def script(path,text):path.write_text('#!/bin/bash\n'+text);path.chmod(0o755)
 script(binary/'id',"echo 0\n")
 script(binary/'systemctl',f"echo systemctl \"$@\" >>'{log}'\nexit 0\n")
 script(binary/'chown','exit 0\n')
 script(binary/'runuser','shift 3\nexec "$@"\n')
 script(base/'runtime/bin/node',f'''echo node "$@" >>'{log}'
if [[ $2 == download ]];then printf fixture >"$3/package.tar.gz";printf checksum >"$3/package.sha256";fi
''')
 script(base/'app/apps/control-next/repair-node.sh',f"echo repair \"$@\" >>'{log}'\n")
 source=(root/'apps/control-next/ssh-menu.sh').read_text().replace('base=/usr/local/lib/vps-panel','base='+str(base))
 menu=p/'menu.sh';menu.write_text(source)
 env={**os.environ,'PATH':str(binary)+':'+os.environ['PATH']};results={}
 def run(input):
  log.write_text('');r=subprocess.run(['bash',str(menu)],input=input,text=True,capture_output=True,env=env,timeout=5);assert r.returncode==0,r.stderr;return log.read_text()
 output=run('1\n');assert 'download' in output and 'repair ' in output;results['update']=True
 output=run('2\n1\n');assert 'repair' in output;results['reinstall']=True
 output=run('2\n2\nDELETE\n');assert 'uninstall.mjs --purge-data' in output;results['uninstall']=True
 output=run('3\n1\n');assert 'maintenance.mjs start' in output and 'enable --now vps-panel-worker.service' in output;results['start']=True
 output=run('3\n2\n');assert 'maintenance.mjs stop' in output and output.index('stop vps-panel-worker.service')<output.index('maintenance.mjs stop');results['stop']=True
 assert 'maintenance.mjs status' in run('4\n');results['status']=True
 output=run('2\n2\nNO\n');assert 'uninstall.mjs' not in output;assert 'node ' not in run('0\n');results['cancel']=True
 print(json.dumps(results))
