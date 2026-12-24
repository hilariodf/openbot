### Fixed

- When you archive or stop a thread that still waits, your message stays in the thread, and you can read it after a restore. Before, the message was lost with no warning. The message does not run by itself: send it again to start it. On a joined server, the server must also be on the new version.
- An agent that looks in its chat history now finds a message that still waits in one of its other threads. Before, such a thread looked empty.
