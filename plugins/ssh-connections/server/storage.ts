import * as fs from "node:fs/promises";
import { constants as c } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { fields, fingerprint, id, result } from "../shared/contracts";
import { validate } from "./validation";
import { run } from "./process";

export const hostKey = fingerprint.extend({ algorithm: z.string().regex(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521))$/), fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/), blob: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(8192) });
const entry = fields.extend({ id, revision: id, publicKey: z.string().regex(/^ssh-ed25519 [A-Za-z0-9+/=]+ paseo:[a-f0-9-]+$/), fingerprint: z.string(), trusted: z.array(hostKey), createdAt: z.string(), updatedAt: z.string(), last: result });
const database = z.object({ schemaVersion: z.literal(1), connections: z.array(entry) });
export type HostKey = z.infer<typeof hostKey>;
export type Entry = z.infer<typeof entry>;
export const notTested = { code: "not_tested", at: null } as const;
export const absent = (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT";

export async function inspect(file: string) {
  try { return await fs.lstat(file); } catch (error) { if (absent(error)) return undefined; throw error; }
}
export async function fileRead(file: string, privateFile = true) {
  const handle = await fs.open(file, c.O_RDONLY | c.O_NOFOLLOW | c.O_NONBLOCK);
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.uid !== process.getuid?.() || st.nlink !== 1 || (privateFile && (st.mode & 0o777) !== 0o600) || st.size > 2 * 1024 * 1024) throw Error("Unexpected SSH file ownership, mode, or size.");
    return { data: await handle.readFile(), st };
  } finally { await handle.close(); }
}
export async function atomic(file: string, data: string | Buffer, mode = 0o600, guard?: () => Promise<void>) {
  const tmp = path.join(path.dirname(file), `.paseo-${randomUUID()}.tmp`);
  const handle = await fs.open(tmp, "wx", mode);
  try {
    try { await handle.writeFile(data); await handle.chmod(mode); await handle.sync(); } finally { await handle.close(); }
    await guard?.();
    await fs.rename(tmp, file);
    const parent = await fs.open(path.dirname(file), c.O_RDONLY | c.O_DIRECTORY | c.O_NOFOLLOW);
    try { await parent.sync(); } finally { await parent.close(); }
  } finally { await fs.unlink(tmp).catch(error => { if (!absent(error)) throw error; }); }
}

const STORE_ERROR = "SSH Connections metadata or managed files are inconsistent. Inspect or restore ~/.ssh/paseo from backup before making changes.";
export class Storage {
  readonly ssh: string;
  readonly root: string;
  readonly keys: string;
  readonly config: string;
  readonly userConfig: string;
  readonly metadata: string;
  constructor(home: string) {
    if (!path.isAbsolute(home) || /[\x00-\x1f\x7f"\\%$*?\[\]#]/.test(home)) throw Error("The daemon home path contains characters not supported safely by this SSH plugin.");
    this.ssh = path.join(home, ".ssh");
    this.root = path.join(this.ssh, "paseo");
    this.keys = path.join(this.root, "connections");
    this.config = path.join(this.root, "config");
    this.userConfig = path.join(this.ssh, "config");
    this.metadata = path.join(this.root, "connections.json");
  }
  folder(key: string) { return path.join(this.keys, id.parse(key)); }
  identity(key: string) { return path.join(this.folder(key), "id_ed25519"); }
  known(key: string) { return path.join(this.folder(key), "known_hosts"); }
  async directory(dir: string, create: boolean, managed = true) {
    if (create) await fs.mkdir(dir, { mode: 0o700 }).catch(error => { if (error.code !== "EEXIST") throw error; });
    const st = await inspect(dir);
    if (!st) return false;
    if (!st.isDirectory() || st.uid !== process.getuid?.() || (managed ? (st.mode & 0o777) !== 0o700 : (st.mode & 0o022) !== 0)) throw Error("SSH directory is a symlink, is not owned by the daemon user, or has unsafe permissions.");
    return true;
  }
  async lock<T>(fn: () => Promise<T>): Promise<T> {
    await this.directory(this.ssh, true, false);
    await this.directory(this.root, true);
    const handle = await fs.open(path.join(this.root, ".lock"), c.O_RDWR | c.O_CREAT | c.O_NOFOLLOW | c.O_NONBLOCK, 0o600);
    try {
      const st = await handle.stat();
      if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.() || (st.mode & 0o777) !== 0o600) throw Error("Invalid SSH Connections lock file.");
      // Linux flock acts on the shared open-file description. Node retains its fd when flock exits.
      try { await run("flock", ["-x", "-w", "6", "3"], { fd: handle.fd }); }
      catch { throw Error("Could not acquire the SSH Connections lock. Check flock and retry."); }
      await this.directory(this.keys, true);
      return await fn();
    } finally { await handle.close(); }
  }
  async load(): Promise<Entry[]> {
    let raw: Buffer;
    try { raw = (await fileRead(this.metadata)).data; } catch (error) { if (absent(error)) return []; throw Error(STORE_ERROR); }
    try {
      const entries = database.parse(JSON.parse(raw.toString())).connections;
      if (new Set(entries.map(e => e.id)).size !== entries.length || new Set(entries.map(e => e.alias)).size !== entries.length) throw Error();
      for (const e of entries) if (Object.entries(validate(e)).some(([key, value]) => e[key as keyof Entry] !== value)) throw Error();
      return entries;
    } catch { throw Error(STORE_ERROR); }
  }
  async artifacts(e: Entry) {
    try {
      if (!await this.directory(this.folder(e.id), false)) return false;
      // Never read private key bytes into Node; OpenSSH checks the key during login.
      const st = await inspect(this.identity(e.id));
      if (!st?.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.() || (st.mode & 0o777) !== 0o600 || !st.size) return false;
      if (await inspect(this.identity(e.id) + "-cert.pub")) return false;
      if ((await fileRead(this.identity(e.id) + ".pub")).data.toString().trim() !== e.publicKey) return false;
      return (await fileRead(this.known(e.id))).data.toString() === knownText(e);
    } catch { return false; }
  }
  async save(entries: Entry[]) { await atomic(this.metadata, JSON.stringify({ schemaVersion: 1, connections: entries }, null, 2) + "\n"); }
}
export function knownText(e: Entry) { return e.trusted.map(k => `paseo-${e.id} ${k.algorithm} ${k.blob}\n`).join(""); }
