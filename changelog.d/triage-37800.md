### Fixed

- When a provider of an OpenCode agent says how long a usage limit or rate limit lasts, the agent stays on its backup model until that time. Before, OpenBot used only a time in the error text, so the agent went back to the limited model too early, failed, and switched again. On a joined server, the server must also be on the new version.
