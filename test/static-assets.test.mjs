import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {sendStaticAsset} from '../src/static-assets.mjs';

function response(data, encoding, key = 'test-module') {
  const headers = {};
  const res = {
    setHeader(name, value) { headers[name] = value; },
    writeHead(status, values) { assert.equal(status, 200); Object.assign(headers, values); },
    end(body) { this.body = body; }
  };
  sendStaticAsset({headers: {'accept-encoding': encoding}}, res, data, 'text/javascript; charset=utf-8', key);
  return {headers, body: res.body};
}

test('文本资源压缩可还原，禁用gzip的客户端收到原文', () => {
  const source = Buffer.from('const text="中文页面资源";\n'.repeat(200));
  const zipped = response(source, 'gzip, deflate, br');
  assert.equal(zipped.headers['Content-Encoding'], 'gzip');
  assert.deepEqual(gunzipSync(zipped.body), source);
  assert.ok(zipped.body.length < source.length / 2);
  assert.equal(zipped.headers['Content-Length'], zipped.body.length);
  for (const encoding of ['', 'gzip;q=0, br', 'br']) {
    const plain = response(source, encoding);
    assert.equal(plain.headers['Content-Encoding'], undefined);
    assert.deepEqual(plain.body, source);
  }
});

test('替换静态文件后压缩缓存返回新内容', () => {
  response('a'.repeat(2000), 'gzip', 'replace-module');
  const next = response('b'.repeat(2000), 'gzip', 'replace-module');
  assert.equal(gunzipSync(next.body).toString(), 'b'.repeat(2000));
});
