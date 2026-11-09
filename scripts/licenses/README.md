# Desktop third-party notices

`node scripts/licenses/prepare.mjs` generates
`src-tauri/resources/licenses/` without compiling, installing tools, downloading
dependencies, or opening application data. By default it covers macOS arm64,
macOS x64, and Windows x64. Pass `--target universal-apple-darwin` or
`--target x86_64-pc-windows-msvc` to collect a particular release's targets.

The active Cargo cache must already contain both projects' locked dependencies.
The generator uses `cargo metadata --locked --offline --filter-platform` for
`src-tauri/Cargo.toml` and `mcp/native/Cargo.toml`. It conservatively collects all
resolved packages, including build dependencies, rather than claiming to infer
exact linker reachability. It also copies the active Rust toolchain's standard
library copyright notice and license texts, which are absent from Cargo's
dependency graph. Use the same toolchain for generation and the release build.

The generated package entries retain their own license declarations, original
notices, repository URLs, and version-specific source-code links. The project's
Apache-2.0 license does not replace dependency licenses. A missing, malformed,
empty, or unsafe notice fails generation; a failure preserves existing generated
resources. Filesystem paths and Cargo package IDs are not written into the
generated inventory. Tests use temporary directories and synthetic packages.
The root project `LICENSE` is copied verbatim inside the same atomic resource
stage, so it accompanies the third-party notices in the installed `licenses/`
resource directory.

Tauri's build and development hooks invoke `npm run prepare:bundle`: it refreshes
legal UI assets, runs the existing native MCP preparation, fetches the desktop's
locked target dependencies, then invokes the offline notice generator. An
explicit `--target` takes precedence over `TAURI_ENV_TARGET_TRIPLE`; otherwise
the host target is used. Universal Mac builds fetch both native architectures.
This hook can compile and download dependencies; invoking the notice generator
alone still does neither.

## Version-pinned source snapshots

Some published crates omit their repository's license files. `sources.json`
records their exact package version, license declaration, repository,
`.cargo_vcs_info.json` revision and package path. Each text snapshot records its
public URL, original path, local path, and SHA-256. The generator verifies these
against the installed package and snapshot bytes. It never substitutes a newer
revision or retrieves missing files automatically.

To update an affected package:

1. Read the new published crate's `.cargo_vcs_info.json` and Cargo metadata.
2. Inspect the official repository at that exact revision, including the package
   directory and its workspace ancestors, for license and copyright notices.
3. Preserve the complete upstream texts verbatim in `sources/`, updating the
   provenance and byte digests. Do not invent or replace copyright attribution.
4. Generate notices for all supported targets and run
   `node --test tests/desktop-licenses.test.js`. Have another reviewer inspect the
   sources and generated notices before including them in a release.

The `objc2` workspace's pinned `LICENSE.md` files state the applicable licenses
and contain an Apple SDK derivation discussion; they provide links rather than
complete license texts and do not supply package-specific copyright holders.
Those statements are preserved verbatim. Standard MIT, Apache-2.0 and Zlib terms
are supplied from SPDX license-list-data's fixed v3.27.0 commit, explicitly
identified as standard terms. Template placeholders remain placeholders; they
are not guessed package attribution.

`selectors` 0.38.0 has an MPL-2.0 notice in its pinned `selectors/lib.rs` but no
full MPL text in its published package or repository. The small source file is
retained verbatim with its revision URL, alongside Mozilla's official MPL 2.0
text and byte digest. Its inventory entry links to the corresponding published
source package, as do all other dependencies.

These checks verify collection and provenance. They do not certify legal
compatibility or replace a release review of licenses, native SDK terms, or
other assets that are not represented in Cargo metadata.
