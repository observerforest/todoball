import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mcpTargets } from './targets.mjs';
import { runCommand } from './command.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const resources = path.join(root, 'src-tauri/resources/mcp');
const manifest = JSON.parse(await fs.readFile(path.join(resources, 'manifest.json'), 'utf8'));
const binary = manifest.binaries?.[mcpTargets()[0].key];
if (manifest.implementation !== 'native' || !binary) throw new Error('Prepare native MCP before running compatibility tests');
const executable = path.join(resources, binary.path);
await fs.access(executable);
const tests = (await fs.readdir(path.join(root, 'mcp/tests')))
  .filter(name => name.endsWith('.test.mjs')).sort().map(name => `mcp/tests/${name}`);
await runCommand(process.execPath, ['--test', ...tests], {
  cwd: root, env: { ...process.env, TODOBALL_MCP_BINARY: executable },
});
