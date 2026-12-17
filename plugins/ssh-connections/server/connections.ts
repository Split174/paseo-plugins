import * as fs from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { hostname, userInfo } from "node:os";
import path from "node:path";
import type { Connection, Environment, Fields, Fingerprint, Ref, Result } from "../shared/contracts";
import { validate } from "./validation";
import { Storage, atomic, inspect, knownText, notTested, type Entry } from "./storage";
import { assertGenerated, effective, include, includeState, installInclude, render } from "./ssh-config";
import { category, discover, keySet, login, makeKey, publicKeys } from "./probe";
import { run } from "./process";

const dependencies = ["ssh", "ssh-keygen", "ssh-keyscan", "flock"];
async function missing() {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(p => path.isAbsolute(p));
  return (await Promise.all(dependencies.map(async name => {
    for (const dir of dirs) { try { await fs.access(path.join(dir, name), constants.X_OK); return null; } catch { /* try next directory */ } }
    return name;
  }))).filter((name): name is string => !!name);
}
const timestamp = () => new Date().toISOString();
function find(entries: Entry[], ref: Ref) {
  const row = entries.find(e => e.id === ref.id);
  if (!row || row.revision !== ref.revision) throw Error("Connection changed or was removed. Refresh and retry.");
  return row;
}

export class Connections {
  private readonly lifetime = new AbortController();
  private readonly tests = new Map<string, { revision: string; abort: AbortController }>();
  constructor(private readonly home: string, private readonly testConfig?: string) {}
  close() { this.lifetime.abort(); }
  private storage() { if (process.platform !== "linux") throw Error("SSH Connections requires a Linux Paseo daemon."); return new Storage(this.home); }
  async environment(): Promise<Environment> {
    const supported = process.platform === "linux";
    const base = { supported, user: userInfo().username, home: this.home, hostname: hostname(), missing: supported ? await missing() : [] };
    if (!supported) return { ...base, include: "", integration: "conflict" };
    try {
      const s = this.storage();
      await s.directory(s.ssh, false, false);
      if (await s.directory(s.root, false)) {
        await s.directory(s.keys, false);
        // Serialize the consistency check with writers when flock is available.
        if (!base.missing.includes("flock")) await s.lock(async () => assertGenerated(s, await s.load()));
      }
      const integration = (await includeState(s)).state;
      return { ...base, include: include(s), integration };
    } catch { return { ...base, include: "", integration: "conflict", issue: "SSH Connections could not read or validate the managed SSH configuration. Check daemon home, permissions and backups." }; }
  }
  async list() {
    const s = this.storage();
    if (!await s.directory(s.ssh, false, false) || !await s.directory(s.root, false)) return { items: [] };
    return s.lock(async () => {
      const entries = await s.load();
      await assertGenerated(s, entries);
      return { items: await Promise.all(entries.map(e => this.dto(s, e))) };
    });
  }
  private async dto(s: Storage, e: Entry): Promise<Connection> {
    const { trusted, ...fields } = e;
    return { ...fields, trusted: publicKeys(trusted), privateKeyPath: s.identity(e.id), keyMissing: !await s.artifacts(e) };
  }
  private async assertAlias(s: Storage, alias: string) {
    if (!await inspect(s.userConfig)) return;
    let stderr: string;
    try { ({ stderr } = await run("ssh", ["-G", "-vv", ...(this.testConfig ? ["-F", this.testConfig] : []), "--", alias], { timeout: 4_000 })); }
    catch { throw Error("OpenSSH could not parse the SSH config. Fix it before adding or renaming an alias."); }
    for (const line of stderr.split(/\r?\n/)) {
      const m = /^debug\d: (.+) line \d+: Applying options for (.+)$/.exec(line);
      if (m && m[1] !== s.config && m[2].toLowerCase().split(/\s+/).includes(alias)) throw Error("This alias already exists in your SSH config. Choose another alias.");
    }
  }
  async integrate({ allowEdit }: { allowEdit: boolean }) {
    const s = this.storage();
    const configChecks = await s.lock(async () => {
      const entries = await s.load();
      await assertGenerated(s, entries);
      if (allowEdit) {
        if (!await inspect(s.config)) await atomic(s.config, render(s, entries));
        await installInclude(s);
      }
      // Checking without writing also verifies manually managed (e.g. Nix) configs.
      return Promise.all(entries.map(async e => ({ alias: e.alias, ok: await this.matches(s, e) })));
    });
    return { ...await this.environment(), configChecks };
  }
  private async matches(s: Storage, e: Entry) {
    try { await effective(s, e, this.testConfig, this.lifetime.signal); return true; }
    catch { return false; }
  }
  private async commit(s: Storage, before: Entry[], after: Entry[]) {
    // Wrong or interrupted pairs are detected on next load, never silently rebuilt.
    const previous = await inspect(s.config);
    await atomic(s.config, render(s, after));
    try { await s.save(after); }
    catch {
      if (previous) await atomic(s.config, render(s, before)); else await fs.unlink(s.config);
      throw Error("Could not save SSH Connections metadata.");
    }
  }
  async create(input: Fields) {
    const s = this.storage(), fields = validate(input);
    const absent = await missing();
    if (absent.length) throw Error(`Missing daemon dependencies: ${absent.join(", ")}.`);
    return s.lock(async () => {
      const entries = await s.load();
      await assertGenerated(s, entries);
      if (entries.some(e => e.alias === fields.alias)) throw Error("This alias already exists on this daemon.");
      await this.assertAlias(s, fields.alias);
      const id = randomUUID(), at = timestamp();
      await fs.mkdir(s.folder(id), { mode: 0o700 });
      try {
        const keys = await makeKey(s, id);
        const e: Entry = { ...fields, ...keys, id, revision: randomUUID(), createdAt: at, updatedAt: at, last: notTested, trusted: [] };
        await atomic(s.known(id), "");
        if (!await s.artifacts(e)) throw Error("Key files failed validation.");
        await this.commit(s, entries, [...entries, e]);
        return { ...await this.dto(s, e), configMatches: await this.matches(s, e) };
      } catch {
        await fs.rm(s.folder(id), { recursive: true, force: true });
        throw Error("Could not create the SSH key and connection. Check storage permissions and OpenSSH dependencies.");
      }
    });
  }
  async update(input: Fields & Ref) {
    const s = this.storage(), fields = validate(input);
    return s.lock(async () => {
      const entries = await s.load(), old = find(entries, input);
      await assertGenerated(s, entries);
      if (!await s.artifacts(old)) throw Error("Key files are missing or inconsistent. Restore them or remove and recreate the connection.");
      if (entries.some(e => e.id !== old.id && e.alias === fields.alias)) throw Error("This alias already exists on this daemon.");
      if (fields.alias !== old.alias) await this.assertAlias(s, fields.alias);
      const endpointChanged = fields.host !== old.host || fields.port !== old.port;
      const e: Entry = { ...old, ...fields, revision: randomUUID(), updatedAt: timestamp(), trusted: endpointChanged ? [] : old.trusted, last: endpointChanged || fields.user !== old.user ? notTested : old.last };
      if (endpointChanged) await atomic(s.known(e.id), "");
      try { await this.commit(s, entries, entries.map(row => row.id === old.id ? e : row)); }
      catch (error) { if (endpointChanged) await atomic(s.known(e.id), knownText(old)); throw error; }
      return { ...await this.dto(s, e), configMatches: await this.matches(s, e) };
    });
  }
  private async snapshot(s: Storage, ref: Ref) {
    return s.lock(async () => {
      const entries = await s.load(), e = find(entries, ref);
      await assertGenerated(s, entries);
      return e;
    });
  }
  async discover(ref: Ref) {
    const s = this.storage(), e = await this.snapshot(s, ref);
    const keys = publicKeys(await discover(e, this.lifetime.signal));
    await this.snapshot(s, ref);
    return { state: (!e.trusted.length ? "new" : keySet(e.trusted) === keySet(keys) ? "trusted" : "changed") as "new" | "trusted" | "changed", keys };
  }
  async trust(input: Ref & { keys: Fingerprint[]; confirmation: "trust" | "replace" }) {
    const s = this.storage(), old = await this.snapshot(s, input);
    const keys = await discover(old, this.lifetime.signal);
    if (keySet(keys) !== keySet(input.keys)) throw Error("The offered server keys changed. Discover them and verify their fingerprints again.");
    if (input.confirmation !== (old.trusted.length ? "replace" : "trust")) throw Error("Explicit confirmation of server key trust is required.");
    return s.lock(async () => {
      const entries = await s.load(), current = find(entries, input);
      await assertGenerated(s, entries);
      if (!await s.artifacts(current)) throw Error("Local key files are missing or inconsistent.");
      const e: Entry = { ...current, trusted: keys, last: notTested, revision: randomUUID(), updatedAt: timestamp() };
      await atomic(s.known(e.id), knownText(e));
      try { await s.save(entries.map(row => row.id === current.id ? e : row)); }
      catch (error) { await atomic(s.known(e.id), knownText(current)); throw error; }
      return this.dto(s, e);
    });
  }
  cancel(ref: Ref) {
    const job = this.tests.get(ref.id);
    if (!job || job.revision !== ref.revision) return { cancelled: false };
    job.abort.abort();
    return { cancelled: true };
  }
  async test(ref: Ref): Promise<Result> {
    if (this.tests.has(ref.id)) throw Error("A test is already running for this connection.");
    const abort = new AbortController();
    const signal = abort.signal;
    const stop = () => abort.abort();
    this.lifetime.signal.addEventListener("abort", stop, { once: true });
    if (this.lifetime.signal.aborted) stop();
    this.tests.set(ref.id, { revision: ref.revision, abort });
    try {
      const s = this.storage(), e = await this.snapshot(s, ref);
      const status = await (async () => {
        if ((await missing()).length) return "dependency_missing";
        if (!await s.artifacts(e)) return "key_missing";
        try {
          const keys = await discover(e, signal);
          if (!e.trusted.length) return "host_key_untrusted";
          if (keySet(keys) !== keySet(e.trusted)) return "host_key_changed";
        } catch (error) { return category(error); }
        // Match normal configuration to the isolated managed one. Only the exact managed
        // identity may be offered, and the actual network login uses the normal config.
        return s.lock(async () => {
          const entries = await s.load();
          find(entries, ref);
          await assertGenerated(s, entries);
          if (!await s.artifacts(e)) return "key_missing";
          try { await effective(s, e, this.testConfig, signal); }
          catch { return signal.aborted ? "cancelled" : "local_config_conflict"; }
          const isolated = await login(e, s.config, signal);
          if (isolated !== "ok") return isolated;
          return login(e, this.testConfig, signal);
        });
      })();
      const last: Result = { code: status, at: timestamp() };
      return await s.lock(async () => {
        const entries = await s.load();
        const row = entries.find(e => e.id === ref.id && e.revision === ref.revision);
        if (!row) throw Error("Connection changed while the test was running. The stale result was discarded.");
        if (!this.lifetime.signal.aborted) await s.save(entries.map(e => e.id === row.id ? { ...e, last } : e));
        return last;
      });
    } finally { this.lifetime.signal.removeEventListener("abort", stop); this.tests.delete(ref.id); }
  }
  async remove(input: Ref & { confirmation: "delete-local" }) {
    if (input.confirmation !== "delete-local") throw Error("Confirm local deletion first.");
    const s = this.storage();
    return s.lock(async () => {
      const entries = await s.load(), e = find(entries, input);
      await assertGenerated(s, entries);
      const folder = s.folder(e.id), names = ["id_ed25519", "id_ed25519.pub", "known_hosts"];
      const present = await s.directory(folder, false);
      if (present && (await fs.readdir(folder)).some(name => !names.includes(name))) throw Error("Unexpected files in the managed key folder. Inspect it before deleting.");
      this.cancel(input);
      await this.commit(s, entries, entries.filter(row => row.id !== e.id));
      if (present) {
        for (const name of names) await fs.unlink(path.join(folder, name)).catch(error => { if (error.code !== "ENOENT") throw Error("Alias removed, but a local key file could not be deleted. Clean up the managed folder manually."); });
        await fs.rmdir(folder);
      }
      return {};
    });
  }
}
