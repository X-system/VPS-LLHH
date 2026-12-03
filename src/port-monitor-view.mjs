import{safeProbeReason}from'./external-probes.mjs';
export function portMonitorRows(store) {
  const now = store.clock(), encoded = store.get('relay-config'), config = encoded ? JSON.parse(store.unseal(encoded)) : null;
  return Object.values(store.get('port-monitor') || {}).filter(row => {
    if (row.id.startsWith('ssh:')) return true;
    const [protocol, exit] = row.id.split('.');return config?.publicIPv4 === row.address && config?.ports[protocol]?.[exit] === row.port && (row.protocol !== 'udp' || row.domain === config.domain);
  }).map(row => {
    const stale = !row.at || now < row.at || now - row.at > 80 * 60000 || store.get('port-monitor-health')?.ok === false || ['ping.pe','boce.ipip.net'].includes(row.provider);
    const state = ['stopped', 'unsupported'].includes(row.state) ? row.state : stale ? 'unavailable' : row.state;
    const view = {id: 'port-' + row.id, name: row.name + ' · ' + row.protocol.toUpperCase() + ' ' + row.port,
      state: ({normal: 'green', blocked: 'red', checking: 'yellow', stopped: 'black'})[state] || 'grey',
      status: ({normal: '正常', blocked: '疑似被阻断', checking: '正在复测', stopped: '已停止', unsupported: '检测待接入'})[state] || '检测暂不可用',
      detail: state === 'unsupported' ? '此UDP协议尚未接入外部检测；宝塔HTTP/3辅助检测仅适用于Hy2。' : state === 'stopped' ? '当前未监听，不进行外部端口检测。' : state === 'blocked' ? '连续三轮检测海外可达、大陆多地不可达；疑似被阻断，需要进一步核查。' : state === 'checking' ? '首次异常后间隔5分钟复测，共三轮；复测完成前不推送阻断告警。' : state === 'normal' ? row.protocol === 'udp' ? '已收到大陆节点的HTTP/3或QUIC握手回应；每小时检查一次，仅代表Hy2 UDP可达，不代表用户认证和完整代理业务正常。'+(row.certificateWarnings?'部分节点报告证书校验异常，请检查域名证书。':'') : '外部大陆节点可达；每小时检查一次，不代表全部网站或UDP业务正常。' : '尚未取得完整的新结果，不把检测网站故障当成端口阻断。'+(safeProbeReason(row.reason)?' 原因：'+safeProbeReason(row.reason):''),
      critical: state === 'blocked', affects: state === 'blocked'};
    const names={'baota-tcp':'宝塔TCPing','baota-http3':'宝塔HTTP/3'};
    const states={normal:'大陆可达',suspect:'疑似异常',unavailable:'未取得有效结果',unsupported:'不适用'};
    const checks=(Array.isArray(row.checks)?row.checks:[]).slice(0,4).filter(check=>names[check.provider]&&states[check.state]);
    view.detail+=' 检测方式：'+(row.protocol==='udp'?'宝塔HTTP/3（Hy2 UDP辅助检测）':'宝塔TCPing')+'。';
    if(checks.length)view.detail+=' 本轮结果：'+checks.map(check=>names[check.provider]+'（'+states[check.state]+'）').join('、')+'。';
    return view;
  });
}
