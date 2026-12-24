### Fixed

- The context meter of a Codex agent now shows where Codex compacts the chat when the Codex config
  sets a `model_auto_compact_token_limit` that is lower than "Compact chats at". Before, it showed a
  higher point that the chat never reached.
