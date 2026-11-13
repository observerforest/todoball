const instructions = 'TodoBall captures tasks and ideas. Before reading/writing items or when the user mentions unfinished intentions, call read_protocol. Pass known_content_version only if its full content is remembered; unchanged: true means reuse it. For proactive capture: current user instructions > personal conventions > auto-collection switch. Read read_protocol for the current switch and rules.';

/**
 * Provide a state-independent connection reminder; current settings belong in read_protocol.
 * @returns {string} Static instructions shared by both MCP implementations; no user files are read.
 */
export function protocolInstructions() {
  return instructions;
}
