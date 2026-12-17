import {isDeepStrictEqual as equal} from 'node:util';
import {unlink} from 'node:fs/promises';

// Only accept a pure addition. The saved config must describe the same running
// generation, including its TLS, DNS, security rules and existing accounts.
export function tcpAddition(before, next, ids) {
  const added = new Set(ids);
  if (!added.size || added.size !== ids.length || added.size > 128) return null;
  const input = next.inbounds[0];
  if (input.tag !== 'proxy' || !['trojan','vmess'].includes(input.protocol)) return null;
  const clients = input.settings.clients.filter(c => added.has(c.email));
  if (clients.length !== added.size || new Set(clients.map(c => c.email)).size !== added.size) return null;
  const tags = new Set(ids.map(id => 'ip-limit-' + id));
  const outbounds = next.outbounds.filter(o => tags.has(o.tag));
  const rules = next.routing.rules.filter(r => tags.has(r.outboundTag));
  if (rules.length !== outbounds.length || rules.some(r => r.user?.length !== 1 ||
      r.outboundTag !== 'ip-limit-' + r.user[0] || !outbounds.some(o => o.tag === r.outboundTag))) return null;
  if (rules.length && !next.api.services.includes('RoutingService')) return null;
  const original = {...next,
    inbounds:[{...input, settings:{...input.settings,clients:input.settings.clients.filter(c => !added.has(c.email))}}, ...next.inbounds.slice(1)],
    outbounds:next.outbounds.filter(o => !tags.has(o.tag)),
    routing:{...next.routing,rules:next.routing.rules.filter(r => !tags.has(r.outboundTag))}
  };
  if (!equal(before, original)) return null;
  const api = next.inbounds.find(i => i.tag === 'api-in');
  if (api?.listen !== '127.0.0.1' || !Number.isInteger(api.port)) return null;
  return {port:api.port, outbounds, rules, inbound:{tag:'proxy',listen:input.listen,port:input.port,protocol:input.protocol,settings:{clients}}};
}

// Install the IP gateway and routing before making a credential usable.
// CLI exit status alone is unreliable: adu returns zero on partial failure.
export async function applyTcpAddition({plan, path, write, run, current}) {
  const {port,outbounds,rules,inbound} = plan;
  const invoke = async (op, body, args=[]) => {
    await write(path, JSON.stringify(body));
    if (!await current()) throw Error('线路运行状态已变更');
    const {stdout,stderr} = await run(['api',op,'--server=127.0.0.1:'+port,'-timeout=3',...args,path]);
    if (/rpc error|failed|invalid|unknown service/i.test(stdout+'\n'+stderr)) throw Error('在线配置被拒绝');
    return stdout.trim();
  };
  try {
    if (outbounds.length) {
      const reply = await invoke('ado',{outbounds});
      if ((reply.match(/^adding: /gm)||[]).length !== outbounds.length || !reply.endsWith('{}')) return false;
      if (!(await invoke('adrules',{routing:{rules}},['-append'])).endsWith('{}')) return false;
    }
    const text = await invoke('adu',{inbounds:[inbound]});
    return text.endsWith('Added '+inbound.settings.clients.length+' user(s) in total.') && await current();
  } finally {
    await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
  }
}
