"""Resolve the management listener without changing the host's network."""
import os,sys,json,pathlib,ipaddress,re,socket,subprocess,urllib.request,urllib.parse,errno,secrets

def public_ip():
 routes=json.loads(subprocess.check_output(['ip','-j','-4','route','show','default'],text=True))
 preferred=routes[0].get('dev')if routes else None
 links=json.loads(subprocess.check_output(['ip','-j','-4','address','show','scope','global'],text=True))
 links.sort(key=lambda link:link['ifname']!=preferred)
 for link in links:
  for address in link.get('addr_info',[]):
   value=ipaddress.ip_address(address['local'])
   if value.version==4 and value.is_global:return str(value)
 opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
 with opener.open('https://api.ipify.org',timeout=8)as response:value=ipaddress.ip_address(response.read(64).decode().strip())
 if value.version!=4 or not value.is_global:raise ValueError('无法确定公网IPv4')
 return str(value)

def resolve_settings(environment,prior,detect=public_ip):
 bind=environment.get('VPS_INSTALL_BIND',prior.get('VPS_HOST','0.0.0.0'))
 if bind not in('0.0.0.0','127.0.0.1'):raise ValueError('面板绑定地址只支持0.0.0.0或127.0.0.1')
 port=int(environment.get('VPS_INSTALL_PORT',prior.get('VPS_PORT','18445'if environment.get('LLHH_COMPONENT')=='controller'else'18443')))
 if not 1<=port<=65535:raise ValueError('面板端口应在1至65535之间')
 old=urllib.parse.urlparse(prior.get('VPS_ORIGIN',''))
 host=environment.get('VPS_INSTALL_IP')or old.hostname
 if not host or not environment.get('VPS_INSTALL_IP')and host=='127.0.0.1'and bind!='127.0.0.1':host='127.0.0.1'if bind=='127.0.0.1'else detect()
 try:
  address=ipaddress.ip_address(host)
  if address.version!=4:raise ValueError('此版本管理入口暂不支持IPv6')
  san='IP:'+host
 except ValueError:
  if not re.fullmatch(r'(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}',host):raise ValueError('面板地址必须是IPv4或有效域名')
  san='DNS:'+host
 return bind,host,port,san


def listener_description(port,component):
 # Report only listener identities, never command lines or environment values.
 try:
  result=subprocess.run(['ss','-H','-lntp','sport = :'+str(port)],capture_output=True,text=True,timeout=5,check=True)
  identities=[]
  for pid in sorted(set(re.findall(r'pid=(\d+)',result.stdout))):
   try:groups=pathlib.Path('/proc/'+pid+'/cgroup').read_text()
   except OSError:groups=''
   units=re.findall(r'(?:^|/)((?:vps-panel|llhh-controller)-[a-z0-9-]+\.service)(?:/|$)',groups,re.M)
   prefix='llhh-controller-'if component=='controller'else'vps-panel-'
   owner='当前面板服务尚未退出'if any(unit.startswith(prefix)for unit in units)else'其他服务或进程'
   identities.append(owner+' PID '+pid+(' ('+', '.join(units)+')'if units else''))
  return '；'.join(identities)or'未取得监听进程信息，请用 ss -lntp 检查'
 except (OSError,subprocess.SubprocessError):return '未取得监听进程信息，请用 ss -lntp 检查'

class PortInUse(ValueError):pass

def check_listener(bind,port,component='node'):
 try:
  with socket.socket()as server:
   # Match the production listener: a stopped server's accepted connections may
   # remain in TIME_WAIT. Reuse never permits taking over an active TCP listener.
   if os.name=='posix':server.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
   server.bind((bind,port))
 except OSError as error:
  if error.errno!=errno.EADDRINUSE:raise
  raise PortInUse('管理端口 '+str(port)+' 已被占用：'+listener_description(port,component)+'。未停止占用服务；请先确认服务归属或通过 VPS_INSTALL_PORT 指定空闲端口。')from None

def available_settings(environment,prior,detect=public_ip):
 values=resolve_settings(environment,prior,detect)
 component=environment.get('LLHH_COMPONENT','node')
 try:check_listener(values[0],values[2],component);return values
 except PortInUse:
  # Never silently change an existing or explicitly requested listener.
  if environment.get('VPS_INSTALL_PORT')or prior.get('VPS_PORT'):raise
 for _ in range(128):
  port=1025+secrets.randbelow(65530-1025+1)
  if 18446<=port<=18495:continue
  try:check_listener(values[0],port,component)
  except PortInUse:continue
  print('默认管理端口已被占用，已自动选择 '+str(port)+'；保留原占用服务。',file=sys.stderr)
  return values[0],values[1],port,values[3]
 raise ValueError('未找到可用管理端口，请检查本机监听服务。')

if __name__=='__main__':
 try:
  prior={};path=pathlib.Path('/etc/llhh-controller/web.env'if os.environ.get('LLHH_COMPONENT')=='controller'else'/etc/vps-panel/web.env')
  if sys.argv[1]=='1'and path.exists():prior=dict(line.split('=',1)for line in path.read_text().splitlines()if'='in line)
  values=available_settings(os.environ,prior)
  for value in values:print(value)
 except Exception as error:print('面板地址或端口检查失败：'+str(error),file=sys.stderr);sys.exit(1)
