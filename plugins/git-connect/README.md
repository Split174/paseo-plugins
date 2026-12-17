# Paseo Git connect

A Paseo plugin for connecting private GitHub and GitLab repositories using one SSH deploy key per connection.

## Requirements

Paseo 0.13.2 or newer, Linux or macOS on the daemon host, Git and OpenSSH (`ssh`, `ssh-keygen`, `ssh-keyscan`). Port 22 must be reachable. For Docker, persist both `$PASEO_HOME/git-connect` and `~/paseo-repositories`; check ownership and permissions for the daemon user.

## Development

```sh
npm install
npm run typecheck
npm test
```

Install on a daemon with plugins enabled:

```sh
paseo plugin install /absolute/path/to/paseo-git-connect
```

Select the host in the Git connect screen, enter the SSH URL, and generate a key. Add the public key to the repository's Deploy keys settings. Enable write access only if desired. Compare the displayed Ed25519 host fingerprint with the provider's official documentation before confirming it. Connect to clone and open the workspace. Connection tests read access, not write access.

Pending connections are retained so the user can return after adding the key. Connected entries can be selected to reopen their workspace, inspect the public key and fingerprint, and check read access again. The optional Git author name and email are written to the repository's local Git configuration; existing entries show effective values and can be edited. Checkouts use `core.sshCommand` to pin the identity and host key for subsequent Git commands and worktrees. This setting deliberately bypasses the user's SSH configuration; custom proxies and ports are not supported.

To remove a connection, select it, choose **Remove connection**, and type `DELETE`. This deletes the local connection and private key but keeps the checkout by default. You can explicitly choose to delete the checkout as well; this permanently deletes uncommitted and untracked files. Checkout deletion is refused while linked Git worktrees exist. Removal does not delete Paseo projects or workspaces, and does not revoke the key at GitHub or GitLab. Revoke the key yourself. Any retained checkout or worktree that uses the deleted key will lose Git access until reconfigured.

## Security and lifecycle

The plugin runs on the selected daemon and is trusted, unsandboxed code. It stores unencrypted private keys in per-connection directories under `$PASEO_HOME/git-connect` (default `~/.paseo/git-connect`) and clones in `~/paseo-repositories/<id>`. The private key is not sent to the client or agent chat. However, processes and agents with access to the daemon user's files can read or use it. Separate OS users or stronger isolation are required to protect it from those agents. Using a dedicated deploy key limits the scope of access; request write permission only when needed.

The host key is retrieved over the network without prior authentication and is safe to trust only after comparing its fingerprint out of band to the official documentation. The verified key is pinned for future Git operations. If the provider rotates its host key, a new connection currently needs to be created and the old deploy key revoked. If setup is interrupted during cloning, inspect the destination before removing it and retrying. Project removal does not automatically remove a key or revoke it at GitHub/GitLab. Removing a key breaks Git operations for worktrees that rely on it.

The plugin supports only github.com and gitlab.com SSH URLs on port 22, without submodules or custom SSH settings. It does not create repositories, add deploy keys via provider APIs, test push access, rotate keys, or automatically remove keys or checkouts.

## Publishing

Choose your own npm scope, repository URL, and license; remove or change the package name as appropriate. Run `npm pack --dry-run --ignore-scripts`, publish the package or push this repository, and follow the [Paseo plugin publishing guide](https://paseo.sh/docs/plugins/publishing.md). A registry submission for a visual plugin needs a screenshot of the real UI with sample data. This project has not yet been verified end-to-end against a live private repository.
