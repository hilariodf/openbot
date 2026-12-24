### Fixed

- A custom agent that uses a program that OpenBot downloaded, such as the Gemini (Antigravity) CLI,
  now continues to work after OpenBot updates that program. Before, the agent stopped because its
  program was missing when OpenBot removed the old version. On a joined server, the server must also
  be on this version.
