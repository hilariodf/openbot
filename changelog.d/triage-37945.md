### Fixed

- Start a waiting message on the agent's automatic backup model when its provider needs a sign-in. This
  also works for a backup model that you add while the message waits. The agent goes back to its own
  model after the sign-in. Before, the message waited until somebody signed in, also with a ready
  backup. Update the server too, when your agent runs on a joined server.
- Tell an agent why its message to a teammate waits, when the teammate's provider needs a sign-in or
  waits to restart. Before, the agent saw only "queued" and could not tell you the reason.
