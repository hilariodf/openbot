### Fixed

- An agent no longer sends a second "I checked again" reply after a tool failed and then worked in the
  same turn, or after a search of its past chats for one word found nothing. Before, OpenBot could
  read this finished work as not done and send the agent back to it.
