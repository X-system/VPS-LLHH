"""Render the fixed CLI status response without exposing configuration secrets."""
import sys,json
try:
 data=json.loads(sys.stdin.read(524288))
 def clean(value):return ''.join(c for c in str(value)if c.isprintable())[:120]
 print('  服务器名称  '+clean(data.get('serverName','尚未设置')))
 print('  面板角色    '+{'relay':'中转端','exit':'出口端','controller':'总控端'}.get(data.get('role'),'尚未设置'))
 print('  系统管理器  '+('运行中'if data.get('systemAgentAvailable')else'未连接，请尝试修复管理服务'))
 runtime=data.get('runtime')or{}
 if runtime.get('emergencyStop'):print('  业务状态    急停锁定，自动恢复不会启动线路')
 elif runtime.get('maintenance'):print('  业务状态    维护中，线路保持停止')
 elif data.get('role')!='controller':
  profiles=(data.get('system')or{}).get('profiles')or{};active=sum(1 for value in profiles.values()if value.get('active'))
  print('  运行线路    '+str(active)+' 条')
except Exception:
 print('无法读取完整状态，请在SSH菜单选择“启动 / 修复管理服务”。',file=sys.stderr);sys.exit(1)
