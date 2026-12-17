import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { GitConnect } from "./client/connect";
function Sidebar({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="GitBranch" active={currentScreen?.screenId === "connect"} onPress={() => openScreen({ screenId: "connect" })} />;
}
export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "connect", title: "Git connect", Component: GitConnect });
  client.addSidebarHeaderItem({ id: "connect", title: "Git connect", Component: Sidebar });
  return () => {};
}
