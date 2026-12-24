### Fixed

- An agent no longer loses a teammate's reply when its provider cannot start at that moment. OpenBot tries again after 1, 5 and 15 minutes. If the provider still does not start, the agent gets the reply with the next message in that chat. Before, the chat showed the reply, but the agent never read it. On a joined server, the server must also be on the new version.
