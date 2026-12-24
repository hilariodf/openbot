### Fixed

- When the default model of Hermes Agent has a context window smaller than the 64,000 tokens that Hermes needs, OpenBot no longer shows an error message over the open chat, and it no longer tries to start Hermes again and again. The Hermes provider status, and the chat of an agent that uses Hermes, now say what to do: load the model with a larger context length in your local model server, or choose another default model in Hermes. After you change it, send your message again: OpenBot then starts Hermes.
