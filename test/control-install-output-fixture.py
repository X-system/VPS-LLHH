"""Execute the real outer installer with local stubs; no host installation."""
import json,os,pathlib,subprocess,tempfile
root=pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='control-output-') as temporary:
 p=pathlib.Path(temporary);binary=p/'bin';binary.mkdir();base=p/'controller';(base/'runtime/bin').mkdir(parents=True);(base/'app/src').mkdir(parents=True);etc=p/'etc';etc.mkdir();(etc/'web.env').write_text('VPS_ORIGIN=https://fixture.invalid:18445\n');source=p/'source';source.mkdir();package=p/'package';package.write_bytes(b'fixture')
 (source/'install.sh').write_text('#!/bin/bash\nif [[ ${LLHH_INSTALL_QUIET_ADDRESS:-0} != 1 ]];then echo https://fixture.invalid/obsolete-token;fi\n')
 for name,script in {'id':'#!/bin/bash\necho 0\n','systemctl':'#!/bin/bash\nexit 0\n'}.items():
  path=binary/name;path.write_text(script);path.chmod(0o755)
 node=base/'runtime/bin/node';node.write_text('''#!/bin/bash
if [[ $* == *cli.mjs* ]];then printf 'https://fixture.invalid:18445/entrance/#setup=fixture-token\\n';exit 0;fi
body=$(cat)
if [[ $body == *managementHealth* && $FAIL_HEALTH == 1 ]];then exit 7;fi
''');node.chmod(0o755)
 code=(root/'apps/control-next/install-control.sh').read_text().replace('/usr/local/lib/llhh-controller',str(base)).replace('/etc/llhh-controller',str(etc)).replace('/etc/systemd/system',str(p/'units'))
 script=p/'install.sh';script.write_text(code)
 for fail in ('0','1'):
  result=subprocess.run(['bash',str(script),str(source),str(package)],capture_output=True,text=True,env={**os.environ,'PATH':str(binary)+os.pathsep+os.environ['PATH'],'FAIL_HEALTH':fail},timeout=15)
  if fail=='0':assert result.returncode==0 and result.stdout.count('https://fixture.invalid')==1 and 'obsolete-token' not in result.stdout,(result.stdout,result.stderr)
  else:assert result.returncode!=0 and 'https://fixture.invalid' not in result.stdout,(result.stdout,result.stderr)
print(json.dumps({'singleFinalAddress':True,'failedHealthDoesNotPrintAddress':True}))
