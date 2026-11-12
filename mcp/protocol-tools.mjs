import { z } from 'zod';
import { protocolReadResult } from './protocol-response.mjs';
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
    description: "每次读写事项前检查协议。仍记得对应完整内容时传 known_content_version；匹配返回 unchanged: true 和最新 revision，省略正文，否则直接返回全文及 content_version。首次读取或忘记内容时不传版本。写约定前须不传版本完整重读。自动收集按当前协议和个人约定执行，不以启动时提示代替当前规则。不会包含事项列表。",
    inputSchema: {
      language: z.enum(['zh', 'en']).optional().describe("内置说明语言，默认 zh；个人约定保留原文，不翻译。"),
      known_content_version: z.string().optional().describe("仍记得其完整内容的 content_version；首次读取、忘记内容或写约定前省略，以获取全文。"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ language = 'zh', known_content_version }) => {
    try {
      const value = store.read();
      return protocolReadResult(value, language, known_content_version);
    } catch (error) { return fail(error); }
  });
  server.registerTool('write_protocol', {
    title: '更新个人协作约定',
    description: "仅在用户要求时更新个人约定，不改内置说明、自动收集开关或事项。先不传 known_content_version 调用 read_protocol 获取全文，保留未涉及内容，再提交完整 personal_notes 和该次读取的 revision。空字符串清空约定；版本冲突需重读合并，不盲目覆盖。",
    inputSchema: {
      personal_notes: z.string().max(MAX_NOTES_LENGTH).describe("更新后的完整个人约定，不是追加内容。空字符串表示清空。"),
      expected_revision: z.string().min(1).max(128).nullable().describe("完整 read_protocol 返回的 revision，不是 content_version；首次尚无文件时为 null，不能省略。"),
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
