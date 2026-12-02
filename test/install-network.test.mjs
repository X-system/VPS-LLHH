import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

test('安装端口预检区分活动监听与已停止连接，按组件报告归属', async () => {
 const result = await promisify(execFile)(process.platform === 'win32' ? 'python' : 'python3', ['-B', 'test/test_install_network.py'], {timeout:15000,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 assert.match(result.stderr, /Ran 5 tests/);
 assert.match(result.stderr, /OK/);
});
