# SSH Connections for Paseo

Manage SSH aliases on the selected daemon. The plugin generates an Ed25519 key per connection and shows only its public part. It configures ordinary OpenSSH; there is no SSH service, agent tool, or remote shell RPC.

## Install and connect

Requires Paseo **0.13.2 or newer** on the app and daemon, a Linux daemon, and `ssh`, `ssh-keygen`, `ssh-keyscan`, and `flock` (util-linux) on its PATH. The plugin detects missing commands but never installs packages. Host selection follows the Paseo plugin screen; the header and the screen identify the daemon and its Unix account and home.

Enable plugins only on a daemon where you trust the installed code. For a local checkout:

```sh
paseo plugin install /absolute/path/to/monorepo/plugins/ssh-connections
paseo plugin ls
```

1. Open **SSH Connections** in the sidebar. Set up the managed Include only if you want to enable normal SSH aliases. No user SSH config is changed until you consent.
2. Add a connection. The alias starts with `paseo-`. Use a DNS name or IP without brackets, URL, username or port. Use a dedicated account with the permissions you actually want the agent to have, rather than root.
3. Copy the public key into `authorized_keys` for that user on the target. A VPS provider panel may install keys only for root or only when the VM is created.
4. Check the connection. Compare the offered SHA256 host fingerprints with the target's trusted console or another independent source before accepting them. **An SSH key scan shows what answered; it does not authenticate the server.** If the key set changes, checking fails without changing stored trust. Verify and replace it explicitly, or investigate the mismatch.
5. After a successful check, use ordinary `ssh paseo-example` from a terminal or agent running as the same daemon user. The check verifies the exact managed key with an isolated config, then tests normal SSH config resolution and login. A successful backend check does not imply network or key access inside a provider sandbox or a separate agent container. The plugin never changes those settings.

Only the fixed login check runs remotely through the plugin. It does not expose a command field. Checks are manual; a previous successful check is not an online status. The plugin checks the pinned key even if an attacker changes the server between scanning and login.

## User SSH configuration

The plugin adds one marked Include ahead of existing Host/Match blocks and preserves the original bytes. It stores a private backup at `~/.ssh/paseo/user-config.before-include`. If your config is read-only, a symlink, or managed by Home Manager/Nix, the plugin does not touch it. Put the exact Include shown by the UI at the top level of your configuration source and recheck from the plugin. Resolve conflicts in your own config or use another alias; the plugin never removes other Host, IdentityFile, ProxyCommand, RemoteCommand or Match settings. A broad wildcard can add an identity even though the plugin's Host block is first. The effective `ssh -G` result must match before a login check can succeed. OpenSSH can run your own trusted `Match exec` during normal configuration resolution. The plugin intentionally rejects home paths containing SSH quoting/expansion metacharacters; spaces are supported.

Keys are **not encrypted by the plugin** and have no passphrase. The daemon Unix user and processes with the same filesystem access, including agents, can read or use them. This is not a vault, per-agent isolation, or read-only access. The remote SSH user determines privileges.

## Persistence and cleanup

Managed state is in the daemon Unix account's passwd home, **not** `PASEO_HOME` and not the plugin checkout. Keep `~/.ssh/paseo/` (generated config, versioned metadata, and key directories) and the user's managed Include. If migrating, stop the daemon or plugin before copying the directory with private permissions intact. Restore to the same absolute Unix home path for this release: generated config contains absolute paths. Treat backups like private keys. On an interrupted multi-file write, the plugin reports an inconsistency instead of overwriting mismatched files or silently replacing keys; restore matching managed files before continuing.

The [official Paseo Docker image](https://paseo.sh/docs/docker.md#volumes) uses `paseo` (UID/GID `1000:1000`) and `/home/paseo` by default. Keep the following existing Compose mounts (adapt the host paths only):

```yaml
services:
  paseo:
    volumes:
      - ./paseo-home:/home/paseo
      - ./workspace:/workspace
```

This persists `/home/paseo/.ssh` along with the rest of the daemon home. The host volume must have appropriate ownership. To confirm the actual image/user/home and binaries, run on the Docker host:

```sh
docker exec --user paseo paseo getent passwd paseo
docker exec --user paseo paseo sh -c 'command -v ssh ssh-keygen ssh-keyscan flock'
```

If binaries are missing, install them in your own child image (e.g. `openssh-client` and `util-linux` on Debian); the plugin won't install them. Mount a home volume before creating production keys; mounting an empty directory over an existing home hides its files.

Deleting a connection removes its local key files and alias but not the entry in the target's `authorized_keys` and not the target's active SSH sessions. Remove the public key there for revocation. Local file deletion is not secure erase. Reloading, disabling, or uninstalling the plugin leaves configured aliases and keys in place. To remove the plugin's data completely, delete connections in the UI and then, if no longer used, remove just the marked Include and the managed `~/.ssh/paseo` directory. Do not remove the whole `~/.ssh` directory.

## Tests

```sh
npm ci
npm run typecheck
npm test
# Disposable real OpenSSH server and ordinary ssh using a temporary passwd home:
docker build -f test/Dockerfile -t paseo-ssh-connections-test .
docker run --rm --network none paseo-ssh-connections-test
```

Alternatively, `npm run test:integration` runs the same fixture if `PASEO_TEST_SSHD` points to an OpenSSH server executable and `PASEO_TEST_DISPOSABLE_HOME` is the account's actual disposable passwd home under `/tmp`. It skips without both variables. A process-specific NSS fixture also works; setting just `HOME` is not sufficient. The integration test refuses a preexisting `.ssh` directory and connects only to its own loopback test servers. No production host access is needed.
