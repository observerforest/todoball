import { z } from 'zod';
import { baseProtocolText } from '../src/protocol/content.js';
import { protocolReadResult } from './protocol-response.mjs';
import { MAX_NOTES_LENGTH } from '../src/protocol/model.js';
import { createProtocolStore } from './protocol-store.mjs';

/**
 * Register protocol reads and revision-checked writes of personal conventions.
 * @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} server MCP host.
 * @param {Function} storage Resolve the shared task data directory on each call.
 * @param {(source:object) => void} checkAccess Rejects tools when the shared task file requires a newer app.
 * @param {(text:string) => string} displayPath Apply the same home abbreviation used in tool output before hashing the visible notes.
 * @returns {void} Adds read_protocol and write_protocol; built-in instructions remain read-only.
 */
export function registerProtocolTools(server, storage, checkAccess, displayPath) {
  const fail = error => ({ isError: true, content: [{ type: 'text', text:
    String(error).includes('protocol_conflict') ? 'protocol_conflict: 约定已更新。请先 read_protocol，合并用户要改的部分后再提交新 revision；不要盲目覆盖。'
      : String(error).includes('protocol_busy') ? 'protocol_busy: 另一处正在保存，请稍后重新读取协议再试。'
        : String(error).includes('protocol_not_ready') ? 'protocol_not_ready: iCloud 中的约定尚未下载。请在电脑上打开 TodoBall，等文件下载后重新读取；不要将其当成空约定覆盖。'
        : 'protocol_storage_error: 无法读写个人约定，未确认保存成功。请检查数据文件与目录权限。',
  }] });
  server.registerTool('read_protocol', {
    title: '读取协作协议',
    description: "读取内置协议、个人约定和当前自动收集规则。language 可选 zh/en；known_content_version 匹配时返回 unchanged: true 及 revision，不返回正文；省略或不匹配则返回全文。",
    inputSchema: {
      language: z.enum(['zh', 'en']).optional().describe("内置说明语言，默认 zh；个人约定保留原文，不翻译。"),
      known_content_version: z.string().optional().describe("已知的 content_version；可省略，省略或不匹配时返回全文。"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ language = 'zh', known_content_version }) => {
    const source = storage({ readOnly: true });
    if (source.offline()) {
      // Do not represent unavailable personal conventions as a valid empty revision.
      const notice = language === 'en'
        ? 'iCloud is unavailable. Personal conventions and the automatic collection setting are unknown. Only save explicit requests as new items on this Mac. Read the full protocol again when online.'
        : 'iCloud 暂时不可用，个人约定和自动收集设置无法读取。仅在用户明确要求时新增，先存在这台 Mac 上。恢复后重新读取完整协议。';
      return { content: [{ type: 'text', text: notice + '\n\n' + baseProtocolText(language) }] };
    }
    checkAccess(source);
    try {
      const value = createProtocolStore(source.directory).read();
      return protocolReadResult({ ...value, notes: displayPath(value.notes) }, language, known_content_version);
    } catch (error) { return fail(error); }
  });
  server.registerTool('write_protocol', {
    title: '更新个人协作约定',
    description: "仅在用户要求修改约定时，替换完整 personal_notes（最多 8000 字符）；空字符串清空约定。expected_revision 必填，为 read_protocol 返回的 revision，初次无文件时传 null。不改内置说明、自动收集开关或事项。",
    inputSchema: {
      personal_notes: z.string().max(MAX_NOTES_LENGTH).describe("更新后的完整个人约定，不是追加内容。空字符串表示清空。"),
      expected_revision: z.string().min(1).max(128).nullable().describe("完整 read_protocol 返回的 revision，不是 content_version；首次尚无文件时为 null，不能省略。"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ personal_notes, expected_revision }) => {
    const source = storage();
    checkAccess(source);
    try {
      const store = createProtocolStore(source.directory, undefined, source);
      const value = store.write(personal_notes, expected_revision);
      return { content: [{ type: 'text', text: `个人约定已保存。revision: ${value.revision}\n内置说明和待办未改动。` }],
        structuredContent: { personal_notes: value.notes, auto_collect: value.autoCollect, revision: value.revision, updated_at: value.updatedAt } };
    } catch (error) { return fail(error); }
  });
}
