### Fixed

- Adding a custom provider in Server settings > Providers no longer changes the default model for new
  agents when the current default works. Before, the first model of the new provider became the
  default, also when it was a speech or embedding model, and each new agent failed on its first task.
  To use the new provider for new agents, select one of its models in Default model.
- When OpenBot selects the model of a new agent automatically, it now skips a model whose name shows
  that it cannot chat, such as a speech, embedding, image or video model, if the provider has another
  model. A model that you select yourself stays. On a joined server, the server must also be on this
  version.
