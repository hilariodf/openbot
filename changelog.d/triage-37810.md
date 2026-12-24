### Fixed

- When an agent starts a new chat for another agent, it now learns that only the other agent's own chat
  is new. Before, it could tell you that work in a channel also had a clean start, but that work kept
  its earlier context. To reset a channel for all its members, use "New conversation" in the channel
  settings.
