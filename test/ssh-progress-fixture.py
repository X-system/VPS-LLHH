import pathlib,os,pty,select,time,signal,tempfile,json
root=pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='llhh-progress-')as directory:
 script=pathlib.Path(directory)/'progress.sh';script.write_text('set -Eeuo pipefail\nsource '+str(root/'config/install-environment.sh')+'\nllhh_step "正在验证环境"\nllhh_run "检查运行组件" python3 -c "import time;time.sleep(.6)"\nllhh_done\n')
 pid,fd=pty.fork()
 if pid==0:os.environ['TERM']='xterm-256color';os.execv('/bin/bash',['bash',str(script)])
 output=b'';deadline=time.monotonic()+8
 while time.monotonic()<deadline:
  ready,_,_=select.select([fd],[],[],.2)
  if ready:
   try:chunk=os.read(fd,65536)
   except OSError:break
   if not chunk:break
   output+=chunk
 else:os.kill(pid,signal.SIGKILL);raise AssertionError('progress stalled')
 os.close(fd);_,status=os.waitpid(pid,0);text=output.decode('utf-8');assert status==0,text;assert '检查运行组件'in text and '完成'in text and '[··'in text,text
print(json.dumps({'stageProgress':True,'completion':True,'animation':True}))
