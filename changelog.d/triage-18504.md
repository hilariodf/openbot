### Fixed

- When the provider of an agent does not start, a workflow step now shows why it waits and when OpenBot
  tries again, for example "ChatGPT did not start. OpenBot tries again at 14:20." Before, the step
  showed only "Queued", for up to 50 minutes. On a joined server, the server must also be on the new
  version.
- A channel task that cannot start now names the provider and says what to do, in your language.
  Before, it showed only "The provider could not start this assignment. Resume to try again."
