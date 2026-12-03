import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIpipSample} from '../src/ipip-probes.mjs';
const row = {id: 1, area: 'china', name: '江苏镇江(联通)', ip: '11.0.0.2', loss: 0, rtt_avg: 175};
test('RST response is not evidence of an open TCP port', () => {
  const sample = parseIpipSample({...row, text: 'len=40 flags=RA seq=0 rtt=175 ms'}, row.ip);
  assert.equal(sample.ok, false);
  assert.equal(sample.refused, true);
  assert.equal(sample.responseLoss, 0);
});
test('SYN/ACK is positive evidence while mixed resets stay visible', () => {
  const sample = parseIpipSample({...row, text: 'flags=SA\nflags=RA'}, row.ip);
  assert.equal(sample.ok, true);
  assert.equal(sample.refused, true);
  assert.equal(sample.network, '联通');
});
test('foreign nodes and mismatched target observations are excluded', () => {
  assert.equal(parseIpipSample({...row, area: 'hmt'}, row.ip), null);
  assert.equal(parseIpipSample(row, '11.0.0.3'), null);
});
test('missing raw TCP evidence cannot prove port state', () => {
  assert.equal(parseIpipSample({...row, text: ''}, row.ip).tcpState, 'unknown');
});
