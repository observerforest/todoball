import { spawn } from 'node:child_process';

/**
 * Run a build tool with explicit arguments and no shell, without altering system configuration.
 * @param {string} command Build executable resolved by the caller's environment.
 * @param {string[]} args Separate command arguments, never shell source.
 * @param {{cwd: string, capture?: boolean, env?: object}} options Working directory and optional captured output.
 * @returns {Promise<string>} Captured UTF-8 stdout or an empty string; a failed tool rejects the build.
 */
export function runCommand(command, args, { cwd, capture = false, env = process.env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, shell: false, windowsHide: true,
      stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'] });
    const chunks = [];
    child.stdout?.on('data', chunk => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code, signal) => code === 0 ? resolve(Buffer.concat(chunks).toString('utf8'))
      : reject(new Error(`${command} failed (${signal || code})`)));
  });
}
