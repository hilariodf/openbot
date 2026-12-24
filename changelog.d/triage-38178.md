### Fixed

- A channel with agents on OpenCode now continues when the model provider refuses one request with a general error, such as "Upstream request failed". When this happens while the channel chooses who answers, the lead takes the message. When it happens before a channel task did any work, the task runs once more in a new session. Before, the channel said that the lead's model refused the request, or the task stopped until you continued it. If the provider refuses again, the task stops and shows the provider's reason. On a server, the server must also be on this version.
