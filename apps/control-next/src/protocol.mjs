import {generateKeyPairSync, createPublicKey, sign, verify} from 'node:crypto';
import {HttpError} from '../../../src/validation.mjs';

export const machinePath = '/machine/v2/exchange';
export const enrollmentPath = '/machine/v2/enroll';
export const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
export function identity() {
  const pair = generateKeyPairSync('ed25519');
  return {publicKey: pair.publicKey.export({type: 'spki', format: 'pem'}), privateKey: pair.privateKey.export({type: 'pkcs8', format: 'pem'})};
}
// Cache parsed public keys only, keyed by the exact PEM. Every message still
// requires a fresh signature check, including after a node rotates its key.
const verificationKeys=new Map();
function verificationKey(value) {
  if(verificationKeys.has(value))return verificationKeys.get(value);
  try {
    if (typeof value !== 'string' || value.length > 256 || value.includes('PRIVATE')) throw Error();
    const key = createPublicKey(value);
    if (key.asymmetricKeyType !== 'ed25519') throw Error();
    if(verificationKeys.size>=256)verificationKeys.delete(verificationKeys.keys().next().value);
    verificationKeys.set(value,key);
    return key;
  } catch { throw new HttpError(400, '服务器公钥格式不正确'); }
}
export function checkedPublicKey(value) {
  return verificationKey(value).export({type:'spki',format:'pem'});
}
function encoded(purpose, value) {
  const raw = JSON.stringify([purpose, value]);
  if (Buffer.byteLength(raw) > 1024 * 1024) throw new HttpError(413, '通信内容过大');
  return Buffer.from(raw);
}
export function signed(purpose, value, privateKey) {
  return {value, signature: sign(null, encoded(purpose, value), privateKey).toString('base64url')};
}
export function verified(purpose, envelope, publicKey) {
  try {
    if (!envelope || typeof envelope.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature) || !verify(null, encoded(purpose, envelope.value), verificationKey(publicKey), Buffer.from(envelope.signature, 'base64url'))) throw Error();
    return envelope.value;
  } catch { throw new HttpError(401, '通信身份验证失败'); }
}
export function checkedOperation(operation, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new HttpError(400, '任务参数不正确');
  if (['system.inspect','node.disconnect'].includes(operation) && Object.keys(args).length === 0) return {};
  if (operation === 'line.set-enabled' && Object.keys(args).length === 2 && ['hy2.att', 'hy2.direct', 'vmess.att', 'vmess.direct','trojan.att','trojan.direct'].includes(args.line) && typeof args.enabled === 'boolean') return {line: args.line, enabled: args.enabled};
  if(operation==='tcp.configure'&&Object.keys(args).length===1&&['off','bbr','bbrx'].includes(args.mode))return{mode:args.mode};
  const domain=v=>typeof v==='string'&&v.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(v);
  const keys=list=>Object.keys(args).every(k=>list.includes(k));
  if(operation==='certificate.prepare'&&keys(['domain'])&&domain(args.domain))return{domain:args.domain};
  if(operation==='certificate.install'&&keys(['domain','certificate'])&&domain(args.domain)&&typeof args.certificate==='string'&&args.certificate.length<32768)return{domain:args.domain,certificate:args.certificate};
  if(operation==='network.configure'&&keys(['address','listenPort','peers'])&&/^10\.76\.0\.\d{1,3}$/.test(args.address)&&Number.isInteger(args.listenPort)&&args.listenPort>=1024&&args.listenPort<=65535&&Array.isArray(args.peers)&&args.peers.length<=253)return structuredClone(args);
  if(operation==='relay.configure'&&keys(['domain','protocols','attEnabled'])&&domain(args.domain)&&Array.isArray(args.protocols)&&args.protocols.length>0&&args.protocols.length<=3&&new Set(args.protocols).size===args.protocols.length&&args.protocols.every(x=>['hy2','vmess','trojan'].includes(x))&&typeof args.attEnabled==='boolean')return structuredClone(args);
  if(operation==='line.reset-port'&&keys(['line','port'])&&['hy2.att','hy2.direct','vmess.att','vmess.direct','trojan.att','trojan.direct'].includes(args.line)&&Number.isInteger(args.port)&&args.port>1024&&args.port<65530)return{line:args.line,port:args.port};
  throw new HttpError(400, '不支持的任务或参数');
}
