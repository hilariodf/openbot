### Fixed

- When a message in a long channel is edited or deleted, the agents keep the summary of the older messages. Before, OpenBot removed the whole summary and made it again from the first message, which used many model calls. On a joined server, the server must also be on the new version.
