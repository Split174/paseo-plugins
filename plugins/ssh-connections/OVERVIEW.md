# SSH Connections

SSH Connections creates and manages OpenSSH aliases on a Paseo daemon. It generates an Ed25519 key for each connection and shows the public key to add to the target account's authorized keys. The plugin asks you to verify the server fingerprints before pinning them, then checks the key and the normal SSH alias with a fixed login probe.

Requires Paseo 0.13.2 or newer, a Linux daemon, the ssh, ssh-keygen, ssh-keyscan and flock commands, and network access to the target from the daemon. The plugin does not install dependencies or configure the remote account. The interface uses the daemon selected in the plugin screen. With a persistent home volume, Docker deployments retain aliases and keys across container replacement.

The plugin can add a marked Include to the selected daemon user's SSH config after you consent. Symlinked or read-only configs are left unchanged. Keys and configuration stay in the daemon user's SSH directory. The private key is not sent to Paseo clients or agent providers, but a process that can read the daemon user's files may read or use it. It is not a vault or a read-only access profile. A sandbox or separate execution account may prevent an agent from using the alias. The target receives an SSH login and a fixed check command; there is no component to install on the target.

Removal deletes the alias and local key, not the public key in the server's authorized keys or existing sessions. Revoke the public key separately. Plugin uninstall does not remove existing SSH data.
