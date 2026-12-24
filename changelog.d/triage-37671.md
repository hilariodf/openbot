### Fixed

- Agents on an added provider account, such as a second Claude or ChatGPT account, go back to their own
  model when the usage limit of that account resets early. Before, they could stay on the backup model
  until the old reset time. On a joined server, the server must also be on the new version.
