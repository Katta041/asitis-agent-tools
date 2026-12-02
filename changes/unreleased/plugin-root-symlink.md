### Fixed
- The plugin's server died at start (`CONNECTION_CLOSED`, `ERR_ACCESS_DENIED` for `/var`) when the plugin folder was reached through a symlink, as it is on macOS when `CLAUDE_CONFIG_DIR` is under `/var/folders`. The launcher now grants the plugin folder's real path too and starts the server by its real path. Seen on Node 22, 24 and 26.

### Changed
- docs: `--consent` for scripted Gemini CLI installs, and the shared-folder catch with colima or a remote Docker host.
