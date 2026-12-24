### Fixed

- OpenCode agents no longer show leftover tool-call tags, such as `</arg_value></tool_call>`, at the end of a reply. The reply stays, and a teammate that asked for the work also gets it without the tags. When a model writes a whole action as text and does not do it, the error still shows, but the reply above it no longer shows that text. On a joined server, the server must also be on the new version.
