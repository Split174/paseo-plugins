import { spawn, type StdioOptions } from "node:child_process";

export class CommandFailure extends Error {
  readonly #diagnostic: string;
  constructor(readonly kind: "spawn" | "exit" | "timeout" | "limit" | "cancelled", _stdout = "", stderr = "") {
    super("Local command did not complete successfully.");
    this.#diagnostic = stderr;
  }
  get stderr() { return this.#diagnostic; }
}
export function run(file: string, args: string[], options: { timeout?: number; signal?: AbortSignal; fd?: number; input?: string; max?: number } = {}) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    if (options.signal?.aborted) { reject(new CommandFailure("cancelled")); return; }
    const stdio: StdioOptions = [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"];
    if (options.fd !== undefined) stdio.push(options.fd as never);
    // Each command has its own Linux process group: timeout/cancel also terminates helpers.
    const child = spawn(file, args, { stdio, detached: true, env: { ...process.env, PATH: (process.env.PATH ?? "").split(":").filter(dir => dir.startsWith("/")).join(":"), LC_ALL: "C", LANG: "C", SSH_ASKPASS_REQUIRE: "never" } });
    const out: Buffer[] = [], err: Buffer[] = [];
    let size = 0, failure: CommandFailure["kind"] | undefined;
    const stop = (reason: CommandFailure["kind"]) => {
      failure ??= reason;
      if (child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already exited */ } }
    };
    const collect = (target: Buffer[], buf: Buffer) => {
      size += buf.length;
      if (size > (options.max ?? 128 * 1024)) stop("limit");
      else target.push(buf);
    };
    child.stdout?.on("data", (v: Buffer) => collect(out, v));
    child.stderr?.on("data", (v: Buffer) => collect(err, v));
    child.stdin?.on("error", () => { /* early exit; close reports the result */ });
    child.stdin?.end(options.input);
    child.on("error", () => { failure ??= "spawn"; });
    const timer = setTimeout(() => stop("timeout"), options.timeout ?? 8_000);
    const abort = () => stop("cancelled");
    options.signal?.addEventListener("abort", abort, { once: true });
    child.on("close", code => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      const stdout = Buffer.concat(out).toString(), stderr = Buffer.concat(err).toString();
      if (failure || code !== 0) reject(new CommandFailure(failure ?? "exit", stdout, stderr));
      else resolve({ stdout, stderr });
    });
  });
}
