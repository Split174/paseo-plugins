import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connections } from "../server/connections";
import { effective } from "../server/ssh-config";
import { Storage } from "../server/storage";
import { validate } from "../server/validation";
import { CommandFailure, run } from "../server/process";
import { category } from "../server/probe";
import { dto } from "../shared/contracts";

const fields = { alias: "paseo-test", host: "127.0.0.1", port: 2222, user: "agent-check" };
async function fixture(t: { after: (fn: () => Promise<void>) => unknown }) {
  const home = await fs.mkdtemp(join(tmpdir(), "paseo test home "));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const s = new Storage(home);
  await fs.mkdir(s.ssh, { mode: 0o700 });
  return { home, s, service: new Connections(home, s.userConfig) };
}
const mode = async (target: string) => (await fs.stat(target)).mode & 0o777;

test("strict input validation and IPv6 normalization", () => {
  assert.deepEqual(validate({ ...fields, alias: "PASEO-TEST", host: "2001:0DB8:0::1" }), { ...fields, host: "2001:db8::1" });
  for (const patch of [
    { alias: "paseo-a*" }, { alias: "paseo-../x" }, { alias: "paseo-a\r\nUser root" }, { alias: "-F" },
    { host: "ssh://example.org" }, { host: "user@host" }, { host: "host:22" }, { host: "[::1]" }, { host: "::1%eth0" }, { host: "-F" }, { host: "good\nProxyCommand evil" },
    { user: "-o" }, { user: "name space" }, { user: "user\n" }, { port: 0 }, { port: 65536 }, { port: 1.5 },
  ]) assert.throws(() => validate({ ...fields, ...patch }), JSON.stringify(patch));
  assert.throws(() => new Storage("/tmp/%d\nMatch all"));
});

test("persists valid key pair in 0700/0600 storage and exposes only safe DTO", async t => {
  const { home, s, service } = await fixture(t);
  const e = await service.create(fields);
  const publicLine = await fs.readFile(e.privateKeyPath + ".pub", "utf8");
  assert.equal(e.publicKey, publicLine.trim());
  assert.match(e.fingerprint, /^SHA256:/);
  assert.equal(e.keyMissing, false);
  assert.deepEqual(dto.parse(e), e);
  const privateBytes = await fs.readFile(e.privateKeyPath, "utf8");
  assert.ok(!JSON.stringify(await service.list()).includes(privateBytes.trim()));
  assert.ok(!JSON.stringify(e).includes("BEGIN OPENSSH PRIVATE KEY"));
  for (const file of [e.privateKeyPath, e.privateKeyPath + ".pub", s.config, s.metadata, s.known(e.id)]) assert.equal(await mode(file), 0o600);
  for (const dir of [s.root, s.keys, s.folder(e.id)]) assert.equal(await mode(dir), 0o700);
  const restarted = new Connections(home, s.userConfig);
  const { configMatches, ...persisted } = e;
  assert.equal(configMatches, false);
  assert.deepEqual((await restarted.list()).items, [persisted]);
  const updated = await restarted.update({ ...e, alias: "paseo-renamed", port: 22 });
  assert.equal(updated.publicKey, e.publicKey);
  assert.equal(updated.last.code, "not_tested");
  assert.equal(await fs.readFile(e.privateKeyPath, "utf8"), privateBytes);
  await assert.rejects(() => restarted.update({ ...e, user: "other" }), /changed/);
});

test("Include requires consent, is idempotent and preserves other Host/Match semantics", async t => {
  const { s, service } = await fixture(t);
  const original = "# preserved\nHost other\n HostName example.net\n User bob\nMatch originalhost other\n Port 2223\nHost *\n ServerAliveInterval 300\n";
  await fs.writeFile(s.userConfig, original, { mode: 0o640 });
  const base = (await run("ssh", ["-G", "-F", s.userConfig, "other"])).stdout;
  const e = await service.create(fields);
  assert.equal(await fs.readFile(s.userConfig, "utf8"), original);
  assert.equal((await service.integrate({ allowEdit: false })).integration, "absent");
  assert.equal((await service.integrate({ allowEdit: true })).integration, "present");
  const newConfig = await fs.readFile(s.userConfig, "utf8");
  assert.ok(newConfig.endsWith(original));
  assert.equal(await mode(s.userConfig), 0o640);
  assert.equal(await fs.readFile(join(s.root, "user-config.before-include"), "utf8"), original);
  assert.equal(await mode(join(s.root, "user-config.before-include")), 0o600);
  assert.equal((await run("ssh", ["-G", "-F", s.userConfig, "other"])).stdout, base);
  await service.integrate({ allowEdit: true });
  assert.equal(await fs.readFile(s.userConfig, "utf8"), newConfig);
  const row = (await s.load())[0];
  await effective(s, row, s.userConfig);
  await fs.appendFile(s.userConfig, `\nHost *\n IdentityFile "${join(s.ssh, "my-other-key")}"\n HostName should-not-win.example\n`);
  const { stdout } = await run("ssh", ["-G", "-F", s.userConfig, e.alias]);
  assert.match(stdout, /^hostname 127\.0\.0\.1$/m);
  assert.match(stdout, /my-other-key/);
  await assert.rejects(() => effective(s, row, s.userConfig), /identityfile/);
});

test("refuses an explicit alias and leaves symlink/read-only user config intact", async t => {
  const { s, home, service } = await fixture(t);
  const outside = join(home, "read-only config");
  const original = "Host paseo-test\n HostName existing.invalid\n";
  await fs.writeFile(outside, original, { mode: 0o400 });
  await fs.symlink(outside, s.userConfig);
  assert.equal((await service.integrate({ allowEdit: true })).integration, "manual");
  assert.ok((await fs.lstat(s.userConfig)).isSymbolicLink());
  await assert.rejects(() => service.create(fields), /already exists/);
  assert.equal(await fs.readFile(outside, "utf8"), original);
  await fs.unlink(s.userConfig);
  await fs.rename(outside, s.userConfig);
  assert.equal((await service.integrate({ allowEdit: true })).integration, "manual");
  assert.equal(await fs.readFile(s.userConfig, "utf8"), original);
});

test("cooperating service instances serialize concurrent operations and preserve foreign files", async t => {
  const { s, home, service } = await fixture(t);
  const other = new Connections(home, s.userConfig);
  const unrelated = join(s.ssh, "id_ed25519");
  await fs.writeFile(unrelated, "not managed", { mode: 0o600 });
  const e = await service.create(fields);
  const [a, b] = await Promise.all([
    service.create({ ...fields, alias: "paseo-another" }), other.create({ ...fields, alias: "paseo-third" }),
  ]);
  const collision = await Promise.allSettled([service.update({ ...a, alias: "paseo-concurrent" }), other.update({ ...b, alias: "paseo-concurrent" })]);
  assert.equal(collision.filter(r => r.status === "fulfilled").length, 1);
  const [removed] = await Promise.all([service.remove({ ...e, confirmation: "delete-local" }), other.create({ ...fields, alias: "paseo-fourth" })]);
  assert.deepEqual(removed, {});
  await assert.rejects(fs.stat(e.privateKeyPath), { code: "ENOENT" });
  assert.equal(await fs.readFile(unrelated, "utf8"), "not managed");
  assert.equal((await service.list()).items.length, 3);
});

test("missing key, managed symlink and corrupted metadata fail without regenerating or deleting foreign data", async t => {
  const { s, home, service } = await fixture(t);
  const e = await service.create(fields);
  await fs.unlink(e.privateKeyPath);
  assert.equal((await service.list()).items[0].keyMissing, true);
  assert.equal((await service.test(e)).code, "key_missing");
  await assert.rejects(() => service.update({ ...e, user: "other" }), /missing/);
  await assert.rejects(fs.stat(e.privateKeyPath), { code: "ENOENT" });
  const target = join(home, "foreign");
  await fs.writeFile(target, "foreign file", { mode: 0o600 });
  await fs.symlink(target, e.privateKeyPath);
  assert.equal((await service.list()).items[0].keyMissing, true);
  await fs.writeFile(s.metadata, "{ corrupt");
  await assert.rejects(() => service.create({ ...fields, alias: "paseo-new" }), /metadata/);
  assert.equal(await fs.readFile(s.metadata, "utf8"), "{ corrupt");
  assert.equal(await fs.readFile(target, "utf8"), "foreign file");
});

test("bounded subprocess output, timeout, cancellation and safe categories", async () => {
  const stall = ["-e", "setTimeout(() => {}, 60000)"];
  await assert.rejects(run(process.execPath, stall, { timeout: 50 }), { kind: "timeout" });
  const abort = new AbortController();
  const task = run(process.execPath, stall, { signal: abort.signal });
  abort.abort();
  await assert.rejects(task, { kind: "cancelled" });
  await assert.rejects(run(process.execPath, ["-e", "process.stdout.write('x'.repeat(65536))"], { max: 256 }), { kind: "limit" });
  assert.equal(category(new CommandFailure("exit", "", "Permission denied (publickey).")), "authentication_failed");
  assert.equal(category(new CommandFailure("exit", "", "getaddrinfo xxx: Name or service not known")), "dns_failed");
  assert.equal(category(new CommandFailure("exit", "", "Connection refused")), "connection_failed");
});
