### Added

- Move an agent to a backup model before its usage runs out. In the agent settings, open Backup models,
  turn off "Ask before switching" and choose "Switch at", for example 10% left. The next message then
  starts on the first available backup model. The agent goes back to its own model after the usage
  resets, or uses what is left when no backup model is ready. On a joined server, the server must also
  be on the new version.
