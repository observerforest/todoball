# Generated MCP resources

`npm run prepare:mcp` generates `mcp/` for the selected build target. It includes
our bundled MCP server, a pinned official Node executable and dependency licenses.
The Tauri build hook runs this step automatically. Generated executables and caches
are not committed. Node archive versions and SHA-256 hashes are in
`scripts/mcp/node-releases.json`.
