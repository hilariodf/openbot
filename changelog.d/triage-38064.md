### Fixed

- A Hermes agent whose model has no credits left now moves to its backup model. With no backup model,
  the error shows the reason that the model provider gave. Before, the agent stayed on the model with
  no credits, and each message failed with "Hermes could not finish this turn."
