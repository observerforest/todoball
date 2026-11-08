# Generated native MCP resources

`npm run prepare:mcp` compiles the independent Rust MCP service into `mcp/bin/`
and collects third-party dependency licenses. `manifest.json` records native
executable paths, sizes and SHA-256 hashes. A universal Mac build includes both
native architectures. No Node runtime, JavaScript service or source dependencies
are distributed in this directory.

The `mcp/` directory and temporary build stages are ignored generated resources.
Do not commit build outputs. See `docs/development.md` for build and verification.
