"""Run memory-lab with only the server tree in a Windows Job Object."""
import os
if os.name!='nt':raise SystemExit('Requires Windows x64')
if not os.environ.get('HYSTERIA_TEST_BINARY'):raise SystemExit('Set HYSTERIA_TEST_BINARY')
if os.environ.get('LAB_MIB') not in ('512','768','960'):raise SystemExit('Set LAB_MIB to 512, 768 or 960')
os.environ['LAB_WAIT_FOR_CLIENTS']='1'
import ctypes as c,subprocess,sys
from ctypes import wintypes as w
k=c.WinDLL('kernel32',use_last_error=True)
k.CreateJobObjectW.restype=w.HANDLE
job=k.CreateJobObjectW(None,None)
assert job and c.sizeof(c.c_void_p)==8
job=w.HANDLE(job)
info=c.create_string_buffer(144)
c.c_uint32.from_buffer(info,16).value=0x200|0x2000
c.c_uint64.from_buffer(info,120).value=int(os.environ['LAB_MIB'])*1024*1024
if not k.SetInformationJobObject(job,9,info,len(info)):raise c.WinError(c.get_last_error())
p=subprocess.Popen(['node','--import','./test/memory-limit.mjs','test/memory-lab.mjs',sys.argv[1]],creationflags=4,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
clients=[]
try:
 if not k.AssignProcessToJobObject(job,w.HANDLE(int(p._handle))):raise c.WinError(c.get_last_error())
 if c.WinDLL('ntdll').NtResumeProcess(w.HANDLE(int(p._handle))):raise RuntimeError()
 import json
 for i in range(11 if os.environ.get('XRAY_TEST_BINARY') else 10):
  line=p.stdout.readline()
  if not line:raise RuntimeError('Server stopped before client startup')
  msg=json.loads(line);path=msg['path']
  clients.append(subprocess.Popen([os.environ['XRAY_TEST_BINARY'],'run','-config',path] if msg.get('xray') else [os.environ['HYSTERIA_TEST_BINARY'],'client','--config',path],creationflags=0x8000000,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL))
  p.stdin.write(b'go');p.stdin.flush()
 print(p.communicate(timeout=300)[0].decode())
 result=p.returncode
 if not k.QueryInformationJobObject(job,9,info,len(info),None):raise c.WinError(c.get_last_error())
 print('peak job commit MiB', c.c_uint64.from_buffer(info,136).value/1048576)
 sys.exit(result)
finally:
 for client in clients:
  if client.poll() is None:client.terminate()
  client.wait()
 if p.poll() is None:p.kill()
 p.wait()
 k.CloseHandle(job)
