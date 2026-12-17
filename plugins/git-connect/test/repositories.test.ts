import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "git-connect-test-"));
process.env.PASEO_HOME = path.join(tmp, "paseo home");
process.env.HOME = tmp;
const bin = path.join(tmp, "bin");
await fs.mkdir(bin);
async function command(name: string, script: string) { const p = path.join(bin, name); await fs.writeFile(p, `#!/bin/sh\nset -eu\n${script}\n`, { mode: 0o755 }); }
await command("ssh-keygen", `if [ "$1" = "-lf" ]; then echo '256 SHA256:fixture github.com (ED25519)'; else while [ "$1" != "-f" ]; do shift; done; printf private > "$2"; printf 'ssh-ed25519 PUBLIC test\\n' > "$2.pub"; fi`);
await command("ssh-keyscan", `echo 'github.com ssh-ed25519 AAAATEST'`);
await command("git", `printf '%s\\n' "$*" >> '${tmp}/git.log'`);
process.env.PATH = `${bin}:${process.env.PATH}`;
const { parseRemote, prepare, list, connect, author, setAuthor, check, remove } = await import("../server/repositories");

test("remote validation rejects shell, option, alternate host and path attacks", () => {
  assert.equal(parseRemote("ssh://git@gitlab.com/group/sub/repo.git").url, "git@gitlab.com:group/sub/repo.git");
  for (const bad of ["git@evil.com:a/b", "git@github.com:a/../b", "git@github.com:a/-b", "git@github.com:a/b;whoami", "--upload-pack=x", "https://github.com/a/b"]) assert.throws(() => parseRemote(bad), bad);
});
test("prepare, verify fingerprint, clone, and retry registration", async () => {
  const d = await prepare({ url: "git@github.com:owner/repo.git" });
  assert.match(d.publicKey, /^ssh-ed25519 PUBLIC/);
  assert.equal((await list()).items.length, 1);
  let calls = 0;
  const paseo = { workspaces: { open: async (p: string) => { assert.equal(p, d.path); calls++; if (calls === 1) throw Error("registration unavailable"); } } };
  await assert.rejects(connect({ id: d.id, fingerprint: "wrong" }, { paseo }), /fingerprint/);
  await assert.rejects(connect({ id: d.id, fingerprint: d.fingerprint }, { paseo }), /registration unavailable/);
  assert.equal((await list()).items[0].status, "connected");
  assert.equal((await connect({ id: d.id, fingerprint: d.fingerprint }, { paseo })).status, "connected");
  const gitlog = await fs.readFile(path.join(tmp, "git.log"), "utf8");
  assert.equal(gitlog.split("\n").filter(l => l.includes("clone")).length, 1);
  assert.match(gitlog, /StrictHostKeyChecking=yes/);
  assert.match(gitlog, /IdentitiesOnly=yes/);
  assert.match(gitlog, /core.sshCommand/);
  assert.equal((await fs.stat(path.join(process.env.PASEO_HOME!, "git-connect", d.id))).mode & 0o777, 0o700);
});
test("author is written only locally; removing with linked worktrees is blocked", async () => {
  // Use real Git for config and worktree behavior, with isolated HOME and config.
  await command("git", `exec /usr/bin/git "$@"`);
  const id = randomUUID();
  const folder = path.join(process.env.PASEO_HOME!, "git-connect", id);
  const checkout = path.join(tmp, "paseo-repositories", id);
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(checkout, { recursive: true });
  const git = (...args: string[]) => execFileSync("/usr/bin/git", args, { encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q", checkout);
  await fs.writeFile(path.join(folder, "draft.json"), JSON.stringify({ id, url: "git@github.com:owner/repo.git", path: checkout, publicKey: "public", fingerprint: "fingerprint", status: "connected" }));
  await fs.writeFile(path.join(folder, "identity"), "private");
  assert.deepEqual(await author({ id }), { name: "", email: "" });
  await assert.rejects(setAuthor({ id, name: "Name", email: "bad\nemail" }), /valid name and email/);
  assert.deepEqual(await setAuthor({ id, name: " Split174 ", email: " user@example.com " }), { name: "Split174", email: "user@example.com" });
  assert.equal(git("-C", checkout, "config", "--local", "--get", "user.name").trim(), "Split174");
  assert.equal(git("-C", checkout, "config", "--local", "--get", "user.email").trim(), "user@example.com");
  assert.equal(await fs.stat(path.join(tmp, ".gitconfig")).then(() => true, () => false), false);
  await fs.writeFile(path.join(checkout, "file"), "content");
  git("-C", checkout, "add", "file"); git("-C", checkout, "commit", "-qm", "initial");
  const linked = path.join(tmp, "linked-worktree");
  git("-C", checkout, "worktree", "add", "-qb", "linked", linked);
  await assert.rejects(remove({ id, deleteCheckout: true, confirmation: "DELETE" }), /linked worktrees/);
  assert.equal(await fs.readFile(path.join(folder, "identity"), "utf8"), "private");
  git("-C", checkout, "worktree", "remove", linked);
  const result = await remove({ id, deleteCheckout: false, confirmation: "DELETE" });
  assert.equal(result.deletedCheckout, false);
  assert.equal(await fs.readFile(path.join(checkout, "file"), "utf8"), "content");
  assert.equal(await fs.stat(folder).then(() => true, () => false), false);
});
test("deletion rejects unexpected paths and removes an explicitly selected clean checkout", async () => {
  const id = randomUUID();
  const folder = path.join(process.env.PASEO_HOME!, "git-connect", id);
  const checkout = path.join(tmp, "paseo-repositories", id);
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(checkout, { recursive: true });
  execFileSync("/usr/bin/git", ["init", "-q", checkout]);
  const d = { id, url: "git@github.com:owner/repo.git", path: tmp, publicKey: "public", fingerprint: "fingerprint", status: "connected" };
  await fs.writeFile(path.join(folder, "draft.json"), JSON.stringify(d));
  await assert.rejects(remove({ id, deleteCheckout: true, confirmation: "DELETE" }), /Unexpected checkout path/);
  d.path = checkout;
  await fs.writeFile(path.join(folder, "draft.json"), JSON.stringify(d));
  await remove({ id, deleteCheckout: true, confirmation: "DELETE" });
  assert.equal(await fs.stat(checkout).then(() => true, () => false), false);
  assert.equal(await fs.stat(folder).then(() => true, () => false), false);
});
test("check rejects pending connections without reaching the network", async () => {
  const d = await prepare({ url: "git@github.com:owner/pending.git" });
  await assert.rejects(check({ id: d.id }), /Connect the repository first/);
  await remove({ id: d.id, deleteCheckout: false, confirmation: "DELETE" });
});
test.after(async () => { await fs.rm(tmp, { recursive: true, force: true }); });
