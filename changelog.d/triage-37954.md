### Fixed

- A scheduled, script or webhook routine run with nothing to report no longer posts a placeholder such as `[no output]`, `(empty)` or `[No response]`, or an empty-looking message, in the chat. Before, some agents wrote such a text, and the chat showed it as a reply with a notification. OpenBot now keeps the text in the closed routine run. A real short report still shows.
- An agent that does not have OpenBot's tools, such as some custom ACP agents, now gets an instruction for how to end a routine run with no message. On a joined server, the server must also be on the new version.
