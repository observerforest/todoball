import { z } from 'zod';
import { fullProtocolText, protocolText } from '../src/protocol/content.js';
import { MAX_NOTES_LENGTH } from '../src/protocol/model.js';
import { createProtocolStore } from './protocol-store.mjs';

/**
 * Register protocol reads and revision-checked writes of personal conventions.
 * @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} server MCP host.
 * @param {string} directory Shared task data directory.
 * @returns {void} Adds read_protocol and write_protocol; built-in instructions remain read-only.
 */
export function registerProtocolTools(server, directory) {
  const store = createProtocolStore(directory);
  const fail = error => ({ isError: true, content: [{ type: 'text', text:
    String(error).includes('protocol_conflict') ? 'protocol_conflict: 约定已更新。请先 read_protocol，合并用户要改的部分后再提交新 revision；不要盲目覆盖。'
      : String(error).includes('protocol_busy') ? 'protocol_busy: 另一处正在保存，请稍后重新读取协议再试。'
        : String(error).includes('protocol_not_ready') ? 'protocol_not_ready: iCloud 中的约定尚未下载。请在电脑上打开 TodoBall，等文件下载后重新读取；不要将其当成空约定覆盖。'
        : 'protocol_storage_error: 无法读写个人约定，未确认保存成功。请检查数据文件与目录权限。',
  }] });
  server.registerTool('read_protocol', {
    title: '读取协作协议',
    description: '开始协作时读取 TodoBall 内置说明和用户的个人约定。返回 personal_notes 和 revision；写约定前必须重新读取。不会包含待办列表。',
    inputSchema: { language: z.enum(['zh', 'en']).optional().describe('内置说明语言，默认 zh；用户约定原文不翻译') },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ language = 'zh' }) => {
    try {
      const value = store.read();
      const full = fullProtocolText(language, value.notes, value.autoCollect);
      return { content: [{ type: 'text', text: `${full}\n\nrevision: ${JSON.stringify(value.revision)}\nupdated_at: ${value.updatedAt === null ? 'null' : new Date(value.updatedAt).toISOString()}` }],
        structuredContent: { protocol_version: 1, builtin_protocol: protocolText(language, value.autoCollect), auto_collect: value.autoCollect, personal_notes: value.notes, revision: value.revision, updated_at: value.updatedAt, full_protocol: full } };
    } catch (error) { return fail(error); }
  });
  server.registerTool('write_protocol', {
    title: '更新个人协作约定',
    description: '仅在用户要求时更新个人约定，不改内置说明或待办。先 read_protocol，保留未涉及内容，再提交完整 personal_notes 和该次读取的 revision。空字符串清空约定；版本冲突需重读合并。',
    inputSchema: {
      personal_notes: z.string().max(MAX_NOTES_LENGTH).describe('更新后的完整个人约定，最多 8000 字符；不是追加内容。空字符串清空。'),
      expected_revision: z.string().min(1).max(128).nullable().describe('read_protocol 返回的 revision；首次尚无文件时为 null，不能省略。'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ personal_notes, expected_revision }) => {
    try {
      const value = store.write(personal_notes, expected_revision);
      return { content: [{ type: 'text', text: `个人约定已保存。revision: ${value.revision}\n内置说明和待办未改动。` }],
        structuredContent: { personal_notes: value.notes, auto_collect: value.autoCollect, revision: value.revision, updated_at: value.updatedAt } };
    } catch (error) { return fail(error); }
  });
}
