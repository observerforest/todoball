import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * Connect a bounded JSON-RPC test client to the exact child it owns, without shell or forced termination.
 * @param {string} command Absolute bundled runtime path.
 * @param {string[]} args Server arguments.
 * @param {object} options Explicit cwd and temporary data environment.
 * @returns {object} request/notify/close methods and an exit promise; shutdown uses EOF then SIGTERM only.
 */
export function createStdioClient(command, args, options) {
  const child = spawn(command, args, { ...options, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map(); let sequence = 0, stderr = '', closed = false;
  const fail = error => {
    for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(error); }
    pending.clear();
  };
  const exited = new Promise(resolve => child.once('close', (code, signal) => {
    closed = true; fail(new Error(`MCP exited (${code ?? signal}): ${stderr}`)); resolve({ code, signal });
  }));
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-64_000); });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    try {
      const message = JSON.parse(line);
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id); clearTimeout(waiter.timer);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
    } catch (error) { fail(new Error(`Non-protocol stdout: ${error.message}`)); }
  });
  const send = message => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  return {
    request(method, params = {}) {
      if (closed) return Promise.reject(new Error('MCP already closed'));
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`MCP timed out: ${method}\n${stderr}`)); }, 15_000);
        pending.set(id, { resolve, reject, timer });
        send({ id, method, params });
      });
    },
    notify(method, params = {}) { send({ method, params }); },
    async close() {
      child.stdin.end();
      const wait = () => new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), 5000);
        exited.then(() => { clearTimeout(timer); resolve(true); });
      });
      if (!(await wait())) {
        child.kill('SIGTERM');
        if (!(await wait())) throw new Error('Owned MCP child did not stop after SIGTERM; no forced termination was attempted.');
      }
      lines.close();
      return exited;
    },
  };
}
