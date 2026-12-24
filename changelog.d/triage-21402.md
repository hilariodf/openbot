### Fixed

- When the model provider of an OpenCode agent limits requests (a rate limit) and the agent has an
  Automatic backup model that can take over, the message now moves to the backup model at once.
  Before, the agent waited until OpenCode stopped trying, which could take a very long time.
- An OpenCode agent with no backup model no longer stops with "OpenCode stopped responding" while
  OpenCode waits for a long rate limit to end.
