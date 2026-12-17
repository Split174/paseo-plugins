import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { ConnectionsScreen } from "./client/connections-screen";

function Item({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="KeyRound" active={currentScreen?.screenId === "connections"} onPress={() => openScreen({ screenId: "connections" })} />;
}
export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "connections", title: "SSH Connections", Component: ConnectionsScreen });
  client.addSidebarHeaderItem({ id: "connections", title: "SSH Connections", Component: Item });
  return () => {};
}
