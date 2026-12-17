import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import * as fs from "node:fs/promises";

const exec = promisify(execFileCallback);
const root = path.join(process.env.PASEO_HOME || path.join(homedir(), ".paseo"), "git-connect");
type Draft = { id: string; url: string; path: string; publicKey: string; fingerprint: string; status: "pending" | "connected" };

// Restrict both the remote and path to avoid SSH/Git option or shell injection.
export function parseRemote(value: string) {
  const match = /^(?:git@(github\.com|gitlab\.com):|ssh:\/\/git@(github\.com|gitlab\.com)\/)([A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)+)$/i.exec(value.trim());
  if (!match) throw new Error("Use an SSH URL such as git@github.com:owner/repository.git (GitHub or GitLab only). Subgroups are supported.");
  const host = (match[1] || match[2]).toLowerCase();
  const repo = match[3];
  if (repo.split("/").some((part) => part === "." || part === "..")) throw new Error("Invalid repository path.");
  return { host, url: `git@${host}:${repo}` };
}
const dir = (id: string) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw new Error("Invalid ID");
  return path.join(root, id);
};
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
async function read(id: string): Promise<Draft> { return JSON.parse(await fs.readFile(path.join(dir(id), "draft.json"), "utf8")); }
async function save(d: Draft) { await fs.writeFile(path.join(dir(d.id), "draft.json"), JSON.stringify(d), { mode: 0o600 }); }

export async function list() {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const entries = await fs.readdir(root, { withFileTypes: true });
  const drafts = await Promise.all(entries.filter(e => e.isDirectory()).map(async e => { try { return await read(e.name); } catch { return null; } }));
  return { items: drafts.filter((d): d is Draft => d !== null) };
}
export async function prepare({ url }: { url: string }): Promise<Draft> {
  const remote = parseRemote(url);
  const id = randomUUID();
  const folder = dir(id);
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    await exec("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", `paseo-${id}`, "-f", path.join(folder, "identity")], { timeout: 15000 });
    const publicKey = (await fs.readFile(path.join(folder, "identity.pub"), "utf8")).trim();
    const scan = await exec("ssh-keyscan", ["-T", "10", "-t", "ed25519", remote.host], { timeout: 15000, maxBuffer: 100000 });
    const lines = scan.stdout.split("\n").filter(line => line.startsWith(`${remote.host} ssh-ed25519 `));
    if (lines.length !== 1) throw new Error("Could not obtain a unique Ed25519 host key. Try again.");
    const hostKey = path.join(folder, "known_hosts.pending");
    await fs.writeFile(hostKey, lines[0] + "\n", { mode: 0o600 });
    const fingerprint = (await exec("ssh-keygen", ["-lf", hostKey, "-E", "sha256"], { timeout: 10000 })).stdout.trim();
    const d: Draft = { id, url: remote.url, path: path.join(homedir(), "paseo-repositories", id), publicKey, fingerprint, status: "pending" };
    await save(d);
    return d;
  } catch (error) { await fs.rm(folder, { recursive: true, force: true }); throw error; }
}
const active = new Set<string>();
async function locked<T>(id: string, operation: () => Promise<T>): Promise<T> {
  dir(id);
  if (active.has(id)) throw new Error("An operation is already in progress for this connection.");
  active.add(id);
  try { return await operation(); } finally { active.delete(id); }
}
function sshCommand(id: string) {
  const folder = dir(id);
  return ["ssh", "-F", "/dev/null", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", `UserKnownHostsFile=${path.join(folder, "known_hosts")}`, "-o", "GlobalKnownHostsFile=/dev/null", "-o", "IdentitiesOnly=yes", "-i", path.join(folder, "identity")].map(q).join(" ");
}
function validateAuthor(name: string, email: string) {
  name = name.trim(); email = email.trim();
  if (!name || !email || name.length > 200 || email.length > 320 || /[\r\n\0]/.test(name + email)) throw new Error("Enter both a valid name and email without line breaks.");
  return { name, email };
}
async function writeAuthor(cwd: string, name: string, email: string) {
  const author = validateAuthor(name, email);
  await exec("git", ["-C", cwd, "config", "--local", "--replace-all", "--", "user.name", author.name], { timeout: 10000 });
  await exec("git", ["-C", cwd, "config", "--local", "--replace-all", "--", "user.email", author.email], { timeout: 10000 });
  return author;
}
function checkoutPath(id: string) { dir(id); return path.join(homedir(), "paseo-repositories", id); }
function assertCheckout(d: Draft, id: string) {
  if (d.id !== id || d.path !== checkoutPath(id)) throw new Error("Unexpected checkout path; refusing the operation.");
}
export async function connect({ id, fingerprint, author }: { id: string; fingerprint: string; author?: { name: string; email: string } }, { paseo }: { paseo: { workspaces: { open: (path: string) => Promise<unknown> } } }): Promise<Draft> {
  return locked(id, async () => {
    if (author) validateAuthor(author.name, author.email);
    const d = await read(id);
    if (fingerprint !== d.fingerprint) throw new Error("Host fingerprint changed. Review it again before connecting.");
    assertCheckout(d, id);
    const folder = dir(id);
    const knownHosts = path.join(folder, "known_hosts");
    if (d.status === "pending") {
      await fs.copyFile(path.join(folder, "known_hosts.pending"), knownHosts);
      const command = sshCommand(id);
      await fs.mkdir(path.dirname(d.path), { recursive: true, mode: 0o700 });
      // Reserve the destination atomically; never remove a pre-existing directory.
      await fs.mkdir(d.path, { mode: 0o700 });
      try {
        await exec("git", ["-c", `core.sshCommand=${command}`, "clone", "--", d.url, d.path], { timeout: 120000, maxBuffer: 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
        await exec("git", ["-C", d.path, "config", "--local", "core.sshCommand", command], { timeout: 10000 });
        if (author) await writeAuthor(d.path, author.name, author.email);
      } catch (error) { await fs.rm(d.path, { recursive: true, force: true }); throw error; }
      d.status = "connected";
      await save(d);
    }
    // Opening the checkout creates a workspace and registers the project. Retry is safe after a registration error.
    await paseo.workspaces.open(d.path);
    return d;
  });
}

export async function author({ id }: { id: string }) {
  const d = await read(id); assertCheckout(d, id);
  if (d.status !== "connected") throw new Error("Connect the repository first.");
  async function get(key: string) {
    try { return (await exec("git", ["-C", d.path, "config", "--get", key], { timeout: 10000 })).stdout.trim(); }
    catch (error) { if ((error as { code?: number }).code === 1) return ""; throw error; }
  }
  return { name: await get("user.name"), email: await get("user.email") };
}
export async function setAuthor({ id, name, email }: { id: string; name: string; email: string }) {
  return locked(id, async () => {
    const d = await read(id); assertCheckout(d, id);
    if (d.status !== "connected") throw new Error("Connect the repository first.");
    return writeAuthor(d.path, name, email);
  });
}
export async function check({ id }: { id: string }) {
  return locked(id, async () => {
    const d = await read(id); assertCheckout(d, id);
    if (d.status !== "connected") throw new Error("Connect the repository first.");
    const remote = parseRemote(d.url);
    await exec("git", ["-c", `core.sshCommand=${sshCommand(id)}`, "ls-remote", "--", remote.url], { timeout: 30000, maxBuffer: 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    return { message: "Read access verified. Write access was not tested." };
  });
}
export async function remove({ id, deleteCheckout, confirmation }: { id: string; deleteCheckout: boolean; confirmation: "DELETE" }) {
  if (confirmation !== "DELETE") throw new Error("Confirmation required.");
  return locked(id, async () => {
    const d = await read(id); assertCheckout(d, id);
    if (deleteCheckout) {
      let stat;
      try { stat = await fs.lstat(d.path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (stat) {
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Checkout is not a real directory; refusing deletion.");
        const parent = await fs.realpath(path.dirname(d.path));
        if (await fs.realpath(d.path) !== path.join(parent, id)) throw new Error("Checkout resolves outside its expected location.");
        if (d.status !== "connected") throw new Error("Unexpected checkout for a pending connection; remove it manually after inspection.");
        const result = await exec("git", ["-C", d.path, "worktree", "list", "--porcelain", "-z"], { timeout: 10000 });
        const worktrees = result.stdout.split("\0").filter(line => line.startsWith("worktree "));
        if (worktrees.length !== 1) throw new Error("Remove linked worktrees first; deleting the main checkout would break them.");
        if (await fs.realpath(worktrees[0].slice("worktree ".length)) !== await fs.realpath(d.path)) throw new Error("The directory is not the main checkout; refusing deletion.");
        await fs.rm(d.path, { recursive: true });
      }
    }
    await fs.rm(dir(id), { recursive: true });
    return { deletedCheckout: deleteCheckout, checkoutPath: d.path };
  });
}
