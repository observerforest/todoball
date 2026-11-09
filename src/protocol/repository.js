import { PROTOCOL_FILE, nextProtocol, parseProtocol } from './model.js';

/**
 * Access shared conventions through the native bridge or isolated browser preview.
 * @param {(command: string, args: object) => Promise<unknown>} invoke File bridge.
 * @returns {{read: () => Promise<object>, save: (notes: string, revision: string|null, autoCollect?: boolean) => Promise<object>}} Reads and revision-checked saves. Failures never become successful saves.
 */
export function createProtocolRepository(invoke) {
  return {
    async read() { return parseProtocol(await invoke('read_text', { name: PROTOCOL_FILE })); },
    async save(notes, revision, autoCollect = false) {
      const next = nextProtocol(notes, Date.now(), crypto.randomUUID(), autoCollect);
      await invoke('write_protocol', { json: JSON.stringify(next, null, 2), expectedRevision: revision });
      return next;
    },
  };
}
