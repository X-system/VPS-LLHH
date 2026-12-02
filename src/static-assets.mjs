import {gzipSync} from 'node:zlib';

const compressed = new Map();

export function sendStaticAsset(req, res, data, type, key) {
  const source = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const gzip = String(req.headers['accept-encoding'] || '').split(',').some(item => {
    const [name, ...parameters] = item.trim().split(';');
    const quality = parameters.find(value => value.trim().startsWith('q='));
    return name.toLowerCase() === 'gzip' && (!quality || Number(quality.trim().slice(2)) > 0);
  });
  let body = source;
  if (gzip && source.length >= 512 && /^(text\/|application\/javascript)/.test(type)) {
    let entry = compressed.get(key);
    if (!entry || !entry.source.equals(source)) {
      entry = {source, body: gzipSync(source)};
      compressed.set(key, entry);
    }
    body = entry.body;
    res.setHeader('Content-Encoding', 'gzip');
  }
  res.writeHead(200, {'Content-Type': type, 'Content-Length': body.length, Vary: 'Accept-Encoding'});
  res.end(body);
}
