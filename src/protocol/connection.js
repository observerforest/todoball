import { connectionConfig } from './connection-guide.js';

/**
 * Load verified bundled MCP paths without starting the service or editing any client configuration.
 * @param {{invoke: Function, preview: boolean}} options Native read bridge and browser-preview mode.
 * @returns {object} Observable readiness and refresh controls; missing resources never produce a ready configuration.
 */
export function createMcpConnection({ invoke, preview }) {
  let state = { status: preview ? 'preview' : 'loading', context: { preview } }, generation = 0;
  const listeners = new Set();
  const snapshot = () => ({ ...state, context: { ...state.context } });
  const emit = () => listeners.forEach(listener => listener(snapshot()));
  return {
    snapshot,
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    async load() {
      if (preview) return true;
      const token = ++generation;
      state = { status: 'loading', context: {} }; emit();
      try {
        const info = await invoke('mcp_connection_info');
        if (token !== generation) return false;
        if (info?.available !== true || connectionConfig(info).missing.length) throw new Error('bundle_unavailable');
        state = { status: 'ready', context: {
          nodePath: info.nodePath, serverPath: info.serverPath, dataDirectory: info.dataDirectory,
        } };
        return true;
      } catch {
        if (token === generation) state = { status: 'unavailable', context: {} };
        return false;
      } finally { if (token === generation) emit(); }
    },
  };
}
