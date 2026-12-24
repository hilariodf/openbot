### Fixed

- Agents that use a Command Code endpoint on Pi answer again. Command Code now refuses requests with no
  session ID, and OpenBot did not send one. On a joined server, the server must also be on the new version.
