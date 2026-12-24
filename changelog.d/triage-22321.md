### Fixed

- A long ChatGPT chat continues when the safety check of ChatGPT blocks the summary of the older messages. Before, OpenBot said that your new message was blocked and asked for different words, and the next messages failed too. Now OpenBot starts a new ChatGPT session with the recent chat history and sends your message again one time. On a joined server, the server must also be on the new version.
