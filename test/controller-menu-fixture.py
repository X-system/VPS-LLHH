"""Run the actual unified menu with isolated paths and a fake systemd boundary."""
import json,os,pathlib,subprocess,tempfile
root=pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='llhh-controller-menu-')as temporary:
 target=pathlib.Path(temporary);binary=target/'bin';binary.mkdir();state=target/'state.json'
 (binary/'id').write_text('#!/bin/sh\nprintf "0\\n"\n');(binary/'id').chmod(0o755)
 for component in ['node','controller']:
  base=target/component;(base/'runtime/bin').mkdir(parents=True);(base/'app').mkdir();(base/'etc').mkdir();(base/'app/package.json').write_text('{"name":"vps-panel"}')
  (base/'runtime/bin/node').write_text('#!/bin/sh\nexit 0\n');(base/'runtime/bin/node').chmod(0o755)
 (binary/'systemctl').write_text('''#!/usr/bin/env python3
import json,os,sys,pathlib
path=pathlib.Path(os.environ['LLHH_MENU_STATE']);state=json.loads(path.read_text());args=sys.argv[1:];state['calls'].append(args);action=args[0];code=0
if action=='is-failed':code=0 if state['failed'].get(args[-1],False)else 1
elif action=='reset-failed':
 if not state['failed'].get(args[-1],False):code=1
 else:state['failed'][args[-1]]=False
elif action in('enable','restart'):state['active']=True
elif action=='is-active':code=0 if state.get('active')else 3
else:raise RuntimeError('Unexpected systemctl action')
path.write_text(json.dumps(state));sys.exit(code)
''');(binary/'systemctl').chmod(0o755)
 source=(root/'config/llhh').read_text(encoding='utf-8').replace('/usr/local/lib/vps-panel',str(target/'node')).replace('/usr/local/lib/llhh-controller',str(target/'controller')).replace('/etc/vps-panel',str(target/'node/etc')).replace('/etc/llhh-controller',str(target/'controller/etc'))
 menu=target/'llhh';menu.write_text(source,encoding='utf-8')
 for component in ['node','controller']:
  prefix='vps-panel'if component=='node'else'llhh-controller'
  for failed in [False,True]:
   units=[prefix+'-agent.service',prefix+'-web.service']+([prefix+'-ip-certificate.timer']if component=='controller'else[prefix+'-auth.service',prefix+'-worker.service'])
   state.write_text(json.dumps({'failed':{unit:failed for unit in units},'active':False,'calls':[]}))
   result=subprocess.run(['/bin/bash',str(menu),component,'recover-web'],env={**os.environ,'PATH':str(binary)+':'+os.environ['PATH'],'LLHH_CONTROLLER_LOCKED':'1','LLHH_MENU_STATE':str(state)},capture_output=True,text=True,timeout=10)
   assert result.returncode==0,result.stderr
   record=json.loads(state.read_text());assert record['active'];resets=[call for call in record['calls']if call[0]=='reset-failed'];assert len(resets)==(len(units)if failed else 0)
   assert all(not any(('vps-panel-'if component=='controller'else'llhh-controller-')in arg for arg in call)for call in record['calls']),record
 # The last installed component must not replace the other component's menu.
 node_menu=target/'node/app/apps/control-next/ssh-menu.sh';node_menu.parent.mkdir(parents=True);node_menu.write_text('#!/bin/bash\nprintf "HEADLESS_NODE_MENU\\n"\n')
 worker=target/'worker.service';worker.write_text('ExecStart=node /app/apps/control-next/src/node.mjs\n')
 menu.write_text(source.replace('/etc/systemd/system/vps-panel-worker.service',str(worker)),encoding='utf-8')
 env={**os.environ,'PATH':str(binary)+':'+os.environ['PATH'],'LLHH_MENU_STATE':str(state)}
 for args in [['node'],['relay'],['exit']]:
  result=subprocess.run(['/bin/bash',str(menu),*args],env=env,capture_output=True,text=True,timeout=10)
  assert result.returncode==0 and result.stdout.strip()=='HEADLESS_NODE_MENU',(args,result.stderr,result.stdout)
 (target/'controller/app/package.json').rename(target/'controller/app/package.saved')
 result=subprocess.run(['/bin/bash',str(menu)],env=env,capture_output=True,text=True,timeout=10)
 assert result.returncode==0 and result.stdout.strip()=='HEADLESS_NODE_MENU',(result.stderr,result.stdout)
 result=subprocess.run(['/bin/bash',str(menu),'node','install'],env=env,capture_output=True,text=True,timeout=10)
 assert result.returncode==0 and 'https://x-system.github.io/VPS-LLHH/' in result.stdout
 assert 'v0.2.0/bootstrap.sh' not in result.stdout
 for path in ['apps/control-next/install-node.sh','apps/control-next/repair-node.sh']:
  text=(root/path).read_text();assert 'install -m 755 "$base/app/config/llhh" /usr/local/bin/llhh' in text
print(json.dumps({'coldBoot':True,'startLimitRecovery':True,'componentIsolation':True,'headlessMenuRouting':True}))
