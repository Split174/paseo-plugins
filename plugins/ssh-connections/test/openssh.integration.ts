import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs/promises";
import { createServer, connect, type AddressInfo } from "node:net";
import { userInfo, tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { Connections } from "../server/connections";
import { Storage } from "../server/storage";
import { run } from "../server/process";

const sshd = process.env.PASEO_TEST_SSHD;
const disposable = process.env.PASEO_TEST_DISPOSABLE_HOME;

test("disposable sshd: host trust, exact managed identity, ordinary ssh, changed key, reload and deletion", { skip: !sshd || !disposable }, async t => {
  const { username, homedir } = userInfo();
  assert.equal(homedir, disposable, "OpenSSH must use the disposable passwd home");
  assert.ok(homedir.startsWith("/tmp/"), "refusing to test outside a disposable /tmp home");
  const s = new Storage(homedir);
  assert.equal(await fs.lstat(s.ssh).then(() => true, error => { if (error.code !== "ENOENT") throw error; return false; }), false, "start with no SSH config");
  const fixture = await fs.mkdtemp(join(tmpdir(), "paseo-sshd-test-"));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  const authorized = join(fixture, "authorized_keys");
  await fs.writeFile(authorized, "", { mode: 0o600 });
  const serverKey = join(fixture, "server_key");
  const config = join(fixture, "sshd_config");
  const reserve = createServer();
  reserve.listen(0, "127.0.0.1");
  await once(reserve, "listening");
  const port = (reserve.address() as AddressInfo).port;
  await new Promise<void>(resolve => reserve.close(() => resolve()));
  let daemon: ChildProcess | undefined;
  async function stop() {
    if (!daemon || daemon.exitCode !== null || daemon.signalCode !== null) return;
    const exited = once(daemon, "exit");
    daemon.kill(); await exited;
  }
  t.after(stop);
  async function start() {
    await run("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", serverKey]);
    await fs.writeFile(config, `ListenAddress 127.0.0.1\nPort ${port}\nHostKey ${serverKey}\nAuthorizedKeysFile ${authorized}\nPidFile ${join(fixture, "sshd.pid")}\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nStrictModes no\n`, { mode: 0o600 });
    let diagnostics = "";
    daemon = spawn(sshd!, ["-D", "-e", "-f", config], { stdio: ["ignore", "ignore", "pipe"] });
    daemon.stderr?.on("data", chunk => { if (diagnostics.length < 8192) diagnostics += chunk; });
    for (let i = 0; i < 50; i++) {
      const ready = await new Promise<boolean>(resolve => {
        const socket = connect(port, "127.0.0.1");
        socket.once("error", () => resolve(false));
        socket.once("connect", () => { socket.destroy(); resolve(true); });
      });
      if (ready) return;
      if (daemon.exitCode !== null) break;
      await sleep(50);
    }
    assert.fail(`Disposable sshd did not start: ${diagnostics}`);
  }
  await start();
  const service = new Connections(homedir);
  const created = await service.create({ alias: "paseo-disposable", host: "127.0.0.1", port, user: username });
  assert.equal(created.configMatches, false);
  const integration = await service.integrate({ allowEdit: true });
  assert.deepEqual(integration.configChecks, [{ alias: created.alias, ok: true }]);
  assert.equal((await service.test(created)).code, "host_key_untrusted");
  const offered = await service.discover(created);
  assert.equal(offered.state, "new");
  const first = await service.trust({ ...created, keys: offered.keys, confirmation: "trust" });
  assert.equal((await service.test(first)).code, "authentication_failed");
  await fs.writeFile(authorized, created.publicKey + "\n", { mode: 0o600 });
  assert.equal((await service.test(first)).code, "ok");
  assert.equal((await run("ssh", [created.alias, "id -un"])).stdout.trim(), username);
  await stop();
  assert.equal((await service.test(first)).code, "connection_failed");
  await Promise.all([fs.unlink(serverKey), fs.unlink(serverKey + ".pub")]);
  await start();
  assert.equal((await service.test(first)).code, "host_key_changed");
  await assert.rejects(run("ssh", [created.alias, "id -un"]));
  const restarted = new Connections(homedir);
  const existing = (await restarted.list()).items[0];
  assert.equal(existing.publicKey, created.publicKey);
  assert.deepEqual(existing.trusted, offered.keys);
  const changed = await restarted.discover(existing);
  assert.equal(changed.state, "changed");
  await assert.rejects(restarted.trust({ ...existing, keys: offered.keys, confirmation: "replace" }), /changed/);
  const second = await restarted.trust({ ...existing, keys: changed.keys, confirmation: "replace" });
  assert.equal((await restarted.test(second)).code, "ok");
  await restarted.remove({ ...second, confirmation: "delete-local" });
  assert.deepEqual((await restarted.list()).items, []);
  assert.equal(await fs.readFile(authorized, "utf8"), created.publicKey + "\n");
  const opts = await run("ssh", ["-G", created.alias]);
  assert.ok(!opts.stdout.includes(created.privateKeyPath));

  const slow = createServer(socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  const sockets = new Set<import("node:net").Socket>();
  slow.listen(0, "127.0.0.1");
  await once(slow, "listening");
  t.after(() => { for (const socket of sockets) socket.destroy(); slow.close(); });
  const slowPort = (slow.address() as AddressInfo).port;
  const pending = await restarted.create({ alias: "paseo-slow", host: "127.0.0.1", port: slowPort, user: username });
  const connected = once(slow, "connection");
  const checking = restarted.test(pending);
  const stale = assert.rejects(checking, /stale result|Connection changed/);
  await connected;
  const edited = await restarted.update({ ...pending, user: "another-user" });
  assert.equal(restarted.cancel(pending).cancelled, true);
  await stale;
  assert.equal((await restarted.list()).items.find(row => row.id === edited.id)?.last.code, "not_tested");
  const connectedAgain = once(slow, "connection");
  const checkingAgain = restarted.test(edited);
  await connectedAgain;
  assert.equal(restarted.cancel(edited).cancelled, true);
  assert.equal((await checkingAgain).code, "cancelled");
});
