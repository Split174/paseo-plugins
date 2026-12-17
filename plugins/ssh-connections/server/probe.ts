import * as fs from "node:fs/promises";
import { CommandFailure, run } from "./process";
import { hostKey, type Entry, type HostKey, type Storage } from "./storage";
import type { Fingerprint, Status } from "../shared/contracts";

export class NetworkFailure extends Error {
  constructor(readonly code: Status, message: string) { super(message); }
}
export function category(error: unknown): Status {
  if (error instanceof NetworkFailure) return error.code;
  if (!(error instanceof CommandFailure)) return "remote_probe_failed";
  if (error.kind === "spawn") return "dependency_missing";
  if (error.kind === "cancelled") return "cancelled";
  if (error.kind === "timeout") return "timeout";
  if (error.kind === "limit") return "remote_probe_failed";
  const output = error.stderr;
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed|No .*host key is known/i.test(output)) return "host_key_changed";
  if (/Permission denied \(|no mutual signature algorithm/i.test(output)) return "authentication_failed";
  if (/resolve hostname|getaddrinfo|name or service not known|temporary failure in name resolution/i.test(output)) return "dns_failed";
  if (/timed? out/i.test(output)) return "timeout";
  if (/connection refused|connection closed|connection reset|no route|network is unreachable|kex_exchange|unable to negotiate/i.test(output)) return "connection_failed";
  return "remote_probe_failed";
}
export async function makeKey(s: Storage, id: string) {
  const identity = s.identity(id);
  const old = process.umask(0o077);
  let operation;
  try { operation = run("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", `paseo:${id}`, "-f", identity]); }
  finally { process.umask(old); }
  await operation;
  await fs.chmod(identity + ".pub", 0o600);
  const publicKey = (await fs.readFile(identity + ".pub", "utf8")).trim();
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+ paseo:[a-f0-9-]+$/.test(publicKey)) throw Error("OpenSSH did not generate a valid public key.");
  const fingerprint = await keyFingerprint(publicKey);
  return { publicKey, fingerprint };
}
async function keyFingerprint(key: string, signal?: AbortSignal) {
  const { stdout } = await run("ssh-keygen", ["-lf", "-", "-E", "sha256"], { input: key + "\n", signal, timeout: 2_000, max: 4096 });
  const match = /^\d+ (SHA256:[A-Za-z0-9+/]{43}) /.exec(stdout);
  if (!match) throw Error("OpenSSH could not verify the public key fingerprint.");
  return match[1];
}
export const publicKeys = (keys: HostKey[]): Fingerprint[] => keys.map(({ algorithm, fingerprint }) => ({ algorithm, fingerprint }));
export const keySet = (keys: Fingerprint[]) => keys.map(k => `${k.algorithm} ${k.fingerprint}`).sort().join("\n");

export async function discover(e: Entry, signal?: AbortSignal): Promise<HostKey[]> {
  let stdout: string;
  try {
    ({ stdout } = await run("ssh-keyscan", ["-T", "5", "-p", String(e.port), "-t", "ed25519,ecdsa,rsa", "--", e.host], { timeout: 8_000, signal, max: 32 * 1024 }));
  } catch (error) {
    const code = category(error);
    throw new NetworkFailure(code === "remote_probe_failed" ? "connection_failed" : code, "Could not read the SSH server keys. Check DNS, port and network access.");
  }
  const unique = new Map<string, { algorithm: string; blob: string }>();
  for (const line of stdout.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const match = /^\S+ (ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/=]{1,8192})$/.exec(line);
    if (match) unique.set(`${match[1]} ${match[2]}`, { algorithm: match[1], blob: match[2] });
  }
  if (!unique.size || unique.size > 16) throw new NetworkFailure("connection_failed", "No supported SSH host keys were returned.");
  return Promise.all([...unique.values()].map(async k => hostKey.parse({ ...k, fingerprint: await keyFingerprint(`${k.algorithm} ${k.blob}`, signal) })));
}

export async function login(e: Entry, config?: string, signal?: AbortSignal) {
  try {
    const { stdout } = await run("ssh", ["-n", "-T", "-o", "ConnectTimeout=6", ...(config ? ["-F", config] : []), "--", e.alias, "printf 'PASEO_SSH_OK\\n'; id -un"], { signal, timeout: 9_000, max: 32 * 1024 });
    return stdout === `PASEO_SSH_OK\n${e.user}\n` ? "ok" : "remote_probe_failed";
  } catch (error) { return category(error); }
}
