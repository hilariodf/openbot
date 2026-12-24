### Fixed

- Hermes no longer fills with sessions that you did not start. OpenBot opens short Hermes sessions for its own work, such as the check after a turn, memory reviews and the model list. It now deletes each one some seconds after it ends. Your chats stay. This also works for a custom agent that starts `hermes acp`. Sessions from before this update stay; you can delete them in Hermes. On a joined server, the server must also be on the new version.
