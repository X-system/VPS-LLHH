// Parse only fixed `ss -H -lntup` output; never interpolate command text.
export function listenPorts(output) {
  const result = [];
  for (const row of String(output).trim().split('\n')) {
    const fields = row.trim().split(/\s+/), protocol = fields[0], address = fields[4] || '';
    const port = Number(/:(\d+)$/.exec(address)?.[1]);
    if (!['tcp', 'udp'].includes(protocol) || !Number.isInteger(port) || port < 1 || port > 65535 || /^(127\.|\[?::1\]?:)/.test(address)) continue;
    result.push({port, protocol, ssh: protocol === 'tcp' && /"sshd(?:-session)?"/.test(row), pids: [...row.matchAll(/\bpid=(\d+)/g)].map(m => Number(m[1]))});
  }
  return result;
}
