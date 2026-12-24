### Fixed

- On macOS, a Gemini agent with Workspace only no longer shows an approval card for a file write
  outside its folders. Before, Allow on that card could not work: macOS still blocked the write. The
  agent now gets the error at once and goes on, and its instructions tell it to say that you can add
  the folder in its settings, under Folders. Grok, Cursor and the other agents that run in this
  sandbox get the same instructions.
