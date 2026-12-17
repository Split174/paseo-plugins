import type { PluginServerContext } from "@getpaseo/plugin/server";
import { list, prepare, connect, author, setAuthor, check, remove } from "./server/repositories";
import { listRpc, prepareRpc, connectRpc, authorRpc, setAuthorRpc, checkRpc, removeRpc } from "./shared/repositories";
export default function contribute(server: PluginServerContext) {
  server.handle(listRpc, list);
  server.handle(prepareRpc, prepare);
  server.handle(connectRpc, connect);
  server.handle(authorRpc, author);
  server.handle(setAuthorRpc, setAuthor);
  server.handle(checkRpc, check);
  server.handle(removeRpc, remove);
  return () => {};
}
