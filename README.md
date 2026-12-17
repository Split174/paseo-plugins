# Paseo plugins

Two independent plugins share this Git repository. Each folder contains its own manifest, package, tests and instructions.

| Plugin | Directory | Install ID |
| --- | --- | --- |
| [Git Connect](plugins/git-connect/README.md) | `plugins/git-connect` | `paseo-git-connect` |
| [SSH Connections](plugins/ssh-connections/README.md) | `plugins/ssh-connections` | `ssh-connections` |

## Install on a Paseo host

Enable plugins only on a host where you trust the installed code. Use **Settings → Plugins** on the target host or run its CLI. These Git sources install each plugin separately:

```sh
paseo plugin install github:Split174/paseo-git-connect:plugins/git-connect --ref main
paseo plugin install github:Split174/paseo-git-connect:plugins/ssh-connections --ref main
paseo plugin ls
```

If Git Connect is already installed from the repository root, remove that installation with `paseo plugin remove paseo-git-connect` before installing the new subdirectory source. The plugin ID, API and data paths did not change; removing that installation does not remove its existing keys, checkouts, or connections. Do not delete the Git Connect project data directory when changing the plugin source.

For local development, run `npm ci`, `npm run typecheck`, and `npm test` separately in each plugin directory, and pass the absolute path of that directory to `paseo plugin install`. SSH Connections also has a [disposable OpenSSH integration test](plugins/ssh-connections/README.md#tests).
