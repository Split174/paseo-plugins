import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const draft = z.object({ id: z.string().uuid(), url: z.string(), path: z.string(), publicKey: z.string(), fingerprint: z.string(), status: z.enum(["pending", "connected"]) });
export const listRpc = defineRpc({ name: "repositories.list", input: z.object({}), output: z.object({ items: z.array(draft) }) });
export const prepareRpc = defineRpc({ name: "repositories.prepare", input: z.object({ url: z.string().min(1).max(500) }), output: draft });
export const connectRpc = defineRpc({ name: "repositories.connect", input: z.object({ id: z.string().uuid(), fingerprint: z.string().min(1), author: z.object({ name: z.string().max(200), email: z.string().max(320) }).optional() }), output: draft });
export const authorRpc = defineRpc({ name: "repositories.author", input: z.object({ id: z.string().uuid() }), output: z.object({ name: z.string(), email: z.string() }) });
export const setAuthorRpc = defineRpc({ name: "repositories.set-author", input: z.object({ id: z.string().uuid(), name: z.string().max(200), email: z.string().max(320) }), output: z.object({ name: z.string(), email: z.string() }) });
export const checkRpc = defineRpc({ name: "repositories.check", input: z.object({ id: z.string().uuid() }), output: z.object({ message: z.string() }) });
export const removeRpc = defineRpc({ name: "repositories.remove", input: z.object({ id: z.string().uuid(), deleteCheckout: z.boolean(), confirmation: z.literal("DELETE") }), output: z.object({ deletedCheckout: z.boolean(), checkoutPath: z.string() }) });
