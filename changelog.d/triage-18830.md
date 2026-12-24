### Fixed

- On macOS and Linux, an MCP server that you added with `docker run` no longer leaves its container
  running after a chat ends or after **Test connection**. Before, each session could leave one more
  container, which used more and more memory. OpenBot now starts these containers with `--init`, when
  your Docker and the image support it. To turn this off for a server, add `--init=false` before the
  image name in its arguments. Containers that already run stay: stop them once in Docker. On a joined
  server, the server must also be on the new version.
