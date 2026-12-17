import { userInfo } from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { rpc } from "./shared/contracts";
import { Connections } from "./server/connections";

export default function contribute(server: PluginServerContext) {
  const service = new Connections(userInfo().homedir);
  server.handle(rpc.environment, () => service.environment());
  server.handle(rpc.list, () => service.list());
  server.handle(rpc.create, input => service.create(input));
  server.handle(rpc.update, input => service.update(input));
  server.handle(rpc.discover, input => service.discover(input));
  server.handle(rpc.trust, input => service.trust(input));
  server.handle(rpc.test, input => service.test(input));
  server.handle(rpc.cancel, input => service.cancel(input));
  server.handle(rpc.remove, input => service.remove(input));
  server.handle(rpc.integrate, input => service.integrate(input));
  return () => service.close();
}
