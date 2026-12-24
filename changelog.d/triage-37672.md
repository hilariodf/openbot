### Fixed

- In a busy channel, a message that names no agent now gets its agent sooner. Before, OpenBot selected the agent again each time other work in the channel changed, so the message could wait for many minutes. When the model of the channel lead does not answer, the message still waits up to 2 minutes before the lead takes it. On a joined server, the server must also be on the new version.
