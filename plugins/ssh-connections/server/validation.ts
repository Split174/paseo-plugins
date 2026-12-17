import { isIP } from "node:net";
import { fields, type Fields } from "../shared/contracts";

export function validate(input: Fields): Fields {
  const { alias, host, user, port } = fields.parse(input);
  const normalizedAlias = alias.toLowerCase();
  if (!/^paseo-[a-z0-9][a-z0-9-]{0,56}$/.test(normalizedAlias) || /[^A-Za-z0-9-]/.test(alias)) throw new Error("Alias must start with paseo- and contain only ASCII letters, digits and hyphens.");
  const family = isIP(host);
  if (!family && !host.replace(/\.$/, "").split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label) && !/[\r\n]/.test(label))) throw new Error("Enter a DNS name or an IP address without a user, port, or URL.");
  if (host.includes("%")) throw new Error("IPv6 zone IDs are not supported.");
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(user) || /[\r\n]/.test(user)) throw new Error("Invalid SSH user name.");
  return { alias: normalizedAlias, host: family === 6 ? new URL(`http://[${host}]/`).hostname.slice(1, -1) : host.toLowerCase(), port, user };
}
