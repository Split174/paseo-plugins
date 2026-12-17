import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const id = z.uuidv4();
export const fields = z.object({ alias: z.string().max(64), host: z.string().max(253), port: z.number().int().min(1).max(65535), user: z.string().max(64) });
export const ref = z.object({ id, revision: z.uuidv4() });
export const fingerprint = z.object({ algorithm: z.string(), fingerprint: z.string() });
export const status = z.enum(["ok", "not_tested", "host_key_untrusted", "host_key_changed", "authentication_failed", "dns_failed", "connection_failed", "timeout", "local_config_conflict", "key_missing", "dependency_missing", "remote_probe_failed", "cancelled"]);
export const result = z.object({ code: status, at: z.string().nullable() });
export const dto = fields.extend({ id, revision: z.uuidv4(), publicKey: z.string(), fingerprint: z.string(), trusted: z.array(fingerprint), createdAt: z.string(), updatedAt: z.string(), last: result, privateKeyPath: z.string(), keyMissing: z.boolean(), configMatches: z.boolean().optional() });
export const environmentDto = z.object({ supported: z.boolean(), user: z.string(), home: z.string(), hostname: z.string(), missing: z.array(z.string()), include: z.string(), integration: z.enum(["absent", "present", "manual", "conflict"]), issue: z.string().optional(), configChecks: z.array(z.object({ alias: z.string(), ok: z.boolean() })).optional() });
const discovery = z.object({ state: z.enum(["new", "changed", "trusted"]), keys: z.array(fingerprint) });
const empty = z.object({});
export const rpc = {
  environment: defineRpc({ name: "ssh-connections.environment", input: empty, output: environmentDto }),
  list: defineRpc({ name: "ssh-connections.list", input: empty, output: z.object({ items: z.array(dto) }) }),
  create: defineRpc({ name: "ssh-connections.create", input: fields, output: dto }),
  update: defineRpc({ name: "ssh-connections.update", input: ref.extend(fields.shape), output: dto }),
  discover: defineRpc({ name: "ssh-connections.host-keys.discover", input: ref, output: discovery }),
  trust: defineRpc({ name: "ssh-connections.host-keys.trust", input: ref.extend({ keys: z.array(fingerprint).min(1).max(32), confirmation: z.enum(["trust", "replace"]) }), output: dto }),
  test: defineRpc({ name: "ssh-connections.test", input: ref, output: result }),
  cancel: defineRpc({ name: "ssh-connections.cancel", input: ref, output: z.object({ cancelled: z.boolean() }) }),
  remove: defineRpc({ name: "ssh-connections.delete", input: ref.extend({ confirmation: z.literal("delete-local") }), output: empty }),
  integrate: defineRpc({ name: "ssh-connections.config.integrate", input: z.object({ allowEdit: z.boolean() }), output: environmentDto }),
};
export type Fields = z.infer<typeof fields>;
export type Ref = z.infer<typeof ref>;
export type Fingerprint = z.infer<typeof fingerprint>;
export type Status = z.infer<typeof status>;
export type Result = z.infer<typeof result>;
export type Connection = z.infer<typeof dto>;
export type Environment = z.infer<typeof environmentDto>;
