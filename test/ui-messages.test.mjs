import test from'node:test';import assert from'node:assert/strict';import{userMessage}from'../public/ui-messages.mjs';import{panelResponse}from'../public/ui-request.mjs';
test('面向用户的成功、原生异常和网络系统错误均提供中文，现有中文原因保留',()=>{
 for(const message of['Success','Saved successfully','Copied','Cannot read properties of undefined (reading writeText)','TypeError: x is not a function','ECONNREFUSED','EACCES','ENOSPC','CERT_HAS_EXPIRED','ENOTFOUND','request timed out','unexpected native error'])assert.match(userMessage(message),/[\u3400-\u9fff]/);
 assert.equal(userMessage('请先保存 CF 令牌'),'请先保存 CF 令牌');assert.equal(userMessage('BBR已启用'),'BBR已启用');assert.equal(userMessage('Copied'),'已复制');assert.match(userMessage('ECONNREFUSED'),/连接/);assert.match(userMessage('ENOSPC'),/空间不足/);
 assert.match(userMessage('Load failed'),/连接/);assert.match(userMessage('HTTP 401 Unauthorized'),/登录/);assert.match(userMessage('HTTP 429 Too Many Requests'),/频繁/);assert.match(userMessage('HTTP 502 Bad Gateway'),/服务器/);
});
test('接口返回非JSON时给出中文原因，并保留技术异常供诊断',async()=>{const cause=new SyntaxError('Unexpected token <');await assert.rejects(panelResponse({json:async()=>{throw cause;}}),error=>error.cause===cause&&/响应格式异常/.test(error.message));});
