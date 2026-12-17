import * as fs from "node:fs/promises";
import { atomic, fileRead, inspect, type Entry, type Storage } from "./storage";
import { run } from "./process";

const begin = "# BEGIN paseo-ssh-connections", end = "# END paseo-ssh-connections";
export const include = (s: Storage) => `Include "${s.config}"`;
const block = (s: Storage) => `${begin}\n${include(s)}\n${end}\n`;
export function render(s: Storage, entries: Entry[]) {
  return "# Managed by Paseo SSH Connections. Do not edit.\n" + entries.map(e => `
Host ${e.alias}
    HostName ${e.host}
    User ${e.user}
    Port ${e.port}
    IdentityFile "${s.identity(e.id)}"
    IdentitiesOnly yes
    IdentityAgent none
    CertificateFile none
    ForwardAgent no
    ForwardX11 no
    ClearAllForwardings yes
    BatchMode yes
    PreferredAuthentications publickey
    PubkeyAuthentication yes
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    GSSAPIAuthentication no
    HostbasedAuthentication no
    RequestTTY no
    ControlMaster no
    ControlPath none
    StrictHostKeyChecking yes
    HostKeyAlias paseo-${e.id}
    UserKnownHostsFile "${s.known(e.id)}"
    GlobalKnownHostsFile /dev/null
    CheckHostIP no
    VerifyHostKeyDNS no
    UpdateHostKeys no
`).join("");
}
export async function assertGenerated(s: Storage, entries: Entry[]) {
  const existing = await inspect(s.config);
  if (!existing && entries.length === 0) return;
  if (!existing || (await fileRead(s.config)).data.toString() !== render(s, entries)) throw Error("Managed SSH config differs from metadata. Restore the matching managed files before continuing.");
}
export async function includeState(s: Storage) {
  const st = await inspect(s.userConfig);
  if (!st) return { state: "absent" as const };
  if (st.isSymbolicLink() || !st.isFile() || st.uid !== process.getuid?.() || st.nlink !== 1 || !(st.mode & 0o200)) return { state: "manual" as const };
  const file = await fileRead(s.userConfig, false);
  const raw = file.data.toString();
  if (!Buffer.from(raw).equals(file.data)) return { state: "manual" as const };
  const count = (needle: string) => raw.split(needle).length - 1;
  if (count(begin) || count(end)) {
    if (count(begin) !== 1 || count(end) !== 1 || !raw.startsWith(block(s))) return { state: "conflict" as const };
    return { state: "present" as const };
  }
  if (raw.split(/\r?\n/).some(line => /^\s*include(?:\s|=)/i.test(line) && (line.includes(s.config) || /(?:^|\s|["'])paseo\/config(?:\s|["']|$)/.test(line)))) return { state: "manual" as const };
  return { state: "absent" as const, file };
}
export async function installInclude(s: Storage) {
  const current = await includeState(s);
  if (current.state !== "absent") return;
  const file = current.file;
  if (file) {
    const backup = s.root + "/user-config.before-include";
    if (!await inspect(backup)) {
      const handle = await fs.open(backup, "wx", 0o600);
      try { await handle.writeFile(file.data); await handle.sync(); } finally { await handle.close(); }
    }
  }
  await atomic(s.userConfig, Buffer.concat([Buffer.from(block(s)), file?.data ?? Buffer.alloc(0)]), file ? file.st.mode & 0o777 : 0o600, async () => {
    const now = await includeState(s);
    if (now.state !== "absent" || (!!now.file !== !!file) || (file && now.file && (!file.data.equals(now.file.data) || file.st.ino !== now.file.st.ino || file.st.mode !== now.file.st.mode || file.st.mtimeMs !== now.file.st.mtimeMs))) throw Error("Your SSH config changed during integration. Nothing was overwritten; review it and retry.");
  });
}

// Normal OpenSSH reads the passwd home, not HOME. An explicit config is used only in temp-home tests.
export async function effective(s: Storage, e: Entry, testConfig?: string, signal?: AbortSignal) {
  const options = { timeout: 4_000, signal, max: 256 * 1024 };
  const isolated = await run("ssh", ["-G", "-vv", "-F", s.config, "--", e.alias], options);
  const actual = await run("ssh", ["-G", "-vv", ...(testConfig ? ["-F", testConfig] : []), "--", e.alias], options);
  for (const line of actual.stderr.split(/\r?\n/)) {
    const match = /^debug\d: (.+) line \d+: Applying options for (.+)$/.exec(line);
    if (match && match[1] !== s.config && match[2].toLowerCase().split(/\s+/).includes(e.alias)) throw Error("An existing SSH Host block names this alias. Choose a different alias or resolve it manually.");
  }
  const parse = (out: string) => {
    const map = new Map<string, string[]>();
    for (const line of out.trim().split("\n")) {
      const i = line.indexOf(" ");
      if (i < 0) continue;
      const k = line.slice(0, i).toLowerCase();
      map.set(k, [...map.get(k) ?? [], line.slice(i + 1).trimEnd()]);
    }
    return map;
  };
  const expected = parse(isolated.stdout), selected = parse(actual.stdout);
  if (expected.get("identityfile")?.length !== 1 || expected.get("identityfile")?.[0] !== s.identity(e.id) || expected.get("hostname")?.[0] !== e.host || expected.get("user")?.[0] !== e.user || expected.get("port")?.[0] !== String(e.port)) throw Error("OpenSSH did not load the expected isolated connection.");
  for (const k of new Set([...expected.keys(), ...selected.keys()])) {
    const values = selected.get(k);
    // Debian/OpenSSH system defaults. Neither allows a different identity, target, or command.
    if (k === "hashknownhosts" || (k === "sendenv" && values?.join(" ") === "LANG LC_*")) continue;
    if (JSON.stringify(expected.get(k)) !== JSON.stringify(values)) throw Error(`SSH config conflict (${/^[a-z0-9]+$/.test(k) ? k : "option"}). Adjust your SSH config or choose another alias.`);
  }
}
