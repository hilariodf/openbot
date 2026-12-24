### Fixed

- On a Linux X11 desktop, an agent that ran a script with Computer Use could leave a second mouse
  pointer and keyboard behind, and then OpenBot and Chrome could ignore your keyboard. Agents on such
  a desktop now do these actions without a script, and each app comes to the front for its action.
  **Log out of your computer and log in again if a second pointer is still there.** On a joined server,
  the server must also be on the new version.
