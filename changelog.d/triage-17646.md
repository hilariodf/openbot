### Fixed

- An agent no longer sends a second "I checked again" reply after it searched its past chats and
  already gave you all matches, or after a tool failed and then worked in the same turn. Before,
  OpenBot could read this finished work as not done and send the agent back to it.
