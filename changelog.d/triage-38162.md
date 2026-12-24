### Fixed

- Notion and other MCP apps stay signed in more often after a short network failure, for example when a Mac wakes up. When the sign-in service gives no answer to a renewal, OpenBot now tries again in the background within about a minute. Before, it waited until the next use, and the service could then end the sign-in. On a joined server, the server must also be on the new version.
