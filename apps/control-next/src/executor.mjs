import {agentRequest} from '../../../src/agent-client.mjs';
import {checkedOperation} from './protocol.mjs';

// Reuse the existing fixed local system-manager protocol. No shell or user paths.
// The installer must wire this to a dedicated Unix socket and restricted service user.
export function fixedExecutor({request = agentRequest} = {}) {
  return async (operation, args) => {
    args = checkedOperation(operation, args);
    if (operation !== 'line.set-enabled') throw new Error('此项操作不由系统执行器处理');
    const actual = await request(args.enabled ? 'start' : 'stop', {stream: args.line});
    // A skipped start (maintenance/emergency stop), an unknown state, or an
    // unsuccessful systemd transition must never be acknowledged as applied.
    return {ok: actual?.skipped !== true && actual?.active === args.enabled};
  };
}
