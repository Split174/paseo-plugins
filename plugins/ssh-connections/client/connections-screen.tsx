import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { rpc, type Connection, type Status, type Fingerprint } from "../shared/contracts";
import { Button, ConnectionForm, type Theme } from "./connection-form";
import { HostKeyConfirmation } from "./host-key-confirmation";

const messages: Record<Status, string> = {
  ok: "Last check succeeded", not_tested: "Not tested", host_key_untrusted: "Verify the server keys before connecting",
  host_key_changed: "Server keys differ; previous trust is unchanged", authentication_failed: "The server did not accept the managed key",
  dns_failed: "Could not resolve the host", connection_failed: "Could not reach an SSH server at this address and port", timeout: "Connection check timed out",
  local_config_conflict: "Normal SSH config does not match the managed alias. Check the Include and conflicting options",
  key_missing: "Managed key files are missing or inconsistent. Restore them or remove and recreate the entry",
  dependency_missing: "A required daemon command is unavailable", remote_probe_failed: "The fixed SSH probe did not return the expected response", cancelled: "Check cancelled",
};
function statusText(item: Connection) {
  return item.keyMissing ? messages.key_missing : `${messages[item.last.code]}${item.last.at ? `: ${new Date(item.last.at).toLocaleString()}` : ""}`;
}
function Card({ item, theme, refresh, removeSelection, notice }: { item: Connection; theme: Theme; refresh: () => Promise<void>; removeSelection: () => void; notice: (message: string) => void }) {
  const [editing, setEditing] = useState(false), [deleting, setDeleting] = useState(false);
  const [keys, setKeys] = useState<Fingerprint[] | null>(null);
  const ref = { id: item.id, revision: item.revision };
  const updateRpc = useRpc(rpc.update), discoverRpc = useRpc(rpc.discover), testRpc = useRpc(rpc.test), trustRpc = useRpc(rpc.trust), cancelRpc = useRpc(rpc.cancel), removeRpc = useRpc(rpc.remove);
  const update = useMutation({ mutationFn: updateRpc, onSuccess: async value => { setEditing(false); notice(value.configMatches ? "Connection updated; alias configuration verified." : "Connection updated. The ordinary SSH config does not match the alias yet; check the Include and conflicting options."); await refresh(); } });
  const discover = useMutation({ mutationFn: discoverRpc, onSuccess: value => { if (value.state !== "trusted") setKeys(value.keys); } });
  const test = useMutation({ mutationFn: testRpc, onSuccess: async (result) => {
    await refresh();
    if (result.code === "host_key_untrusted" || result.code === "host_key_changed") await discover.mutateAsync(ref).catch(() => undefined);
  } });
  const trust = useMutation({ mutationFn: trustRpc, onSuccess: async value => {
    setKeys(null); await refresh(); test.mutate({ id: value.id, revision: value.revision });
  } });
  const cancel = useMutation({ mutationFn: cancelRpc });
  const remove = useMutation({ mutationFn: removeRpc, onSuccess: async () => { removeSelection(); await refresh(); notice("Removed locally. Revoke the public key on the server if it is no longer needed."); } });
  const busy = update.isPending || discover.isPending || trust.isPending || test.isPending || remove.isPending;
  const text = { color: theme.colors.foreground };
  const error = update.error || discover.error || trust.error || test.error || remove.error || cancel.error;
  return <View style={{ gap: 9 }}>
    <Text style={[text, { fontWeight: "bold", fontSize: 18 }]}>{item.alias}</Text>
    <Text style={text}>{item.user} @ {item.host}, port {item.port}{"\n"}{statusText(item)}</Text>
    <Text style={text}>Add this public key to authorized_keys for {item.user} on {item.host}. A VPS panel may install keys only for root or when the VM is created.</Text>
    <Text selectable style={text}>{item.publicKey}{"\n"}Access key fingerprint: {item.fingerprint}</Text>
    <Button theme={theme} label="Copy public key" onPress={() => void copyText(item.publicKey).then(() => notice("Public key copied."), () => notice("Clipboard unavailable. Select the key and copy it manually."))} />
    <Text selectable style={text}>ssh {item.alias}{"\n"}Private key path on daemon: {item.privateKeyPath}</Text>
    <Text selectable style={text}>Trusted server fingerprints:{"\n"}{item.trusted.length ? item.trusted.map(k => `${k.algorithm} ${k.fingerprint}`).join("\n") : "None"}</Text>
    <Button theme={theme} label={test.isPending ? "Checking…" : "Check connection"} disabled={busy || !!keys || editing || deleting} onPress={() => test.mutate(ref)} />
    {test.isPending && !discover.isPending && <Button theme={theme} label="Cancel check" disabled={cancel.isPending} onPress={() => cancel.mutate(ref)} />}
    {keys && <HostKeyConfirmation item={item} keys={keys} busy={busy} theme={theme} onTrust={() => trust.mutate({ ...ref, keys, confirmation: item.trusted.length ? "replace" : "trust" })} onCancel={() => setKeys(null)} />}
    {editing ? <ConnectionForm initial={item} theme={theme} busy={busy} onSave={fields => update.mutate({ ...fields, ...ref })} onCancel={() => setEditing(false)} /> : <Button theme={theme} label="Edit connection" disabled={busy || !!keys || deleting || item.keyMissing} onPress={() => setEditing(true)} />}
    {deleting ? <View style={{ gap: 8 }}>
      <Text style={text}>This deletes the local key, record and SSH alias on this daemon. To revoke access, remove the public key from authorized_keys on the VM. Active SSH sessions can continue.</Text>
      <Button theme={theme} label="Confirm local deletion" disabled={busy} onPress={() => remove.mutate({ ...ref, confirmation: "delete-local" })} />
      <Button theme={theme} label="Cancel deletion" disabled={busy} onPress={() => setDeleting(false)} />
    </View> : <Button theme={theme} label="Remove connection…" disabled={busy || !!keys || editing} onPress={() => setDeleting(true)} />}
    {!!error && <Text selectable style={text}>{error.message}</Text>}
  </View>;
}
export function ConnectionsScreen(props: PluginScreenProps) {
  return <HostScreen key={props.host.id} {...props} />;
}
function HostScreen({ theme, layout, host }: PluginScreenProps) {
  const [selected, setSelected] = useState<string>(), [adding, setAdding] = useState(false), [consent, setConsent] = useState(false), [notice, setNotice] = useState("");
  const query = useQueryClient(), getEnv = useRpc(rpc.environment), getItems = useRpc(rpc.list);
  const env = useQuery({ queryKey: ["ssh-connections", "environment"], queryFn: () => getEnv({}), refetchOnWindowFocus: false });
  const items = useQuery({ queryKey: ["ssh-connections", "list"], queryFn: () => getItems({}), enabled: !!env.data?.supported && !env.data?.missing.includes("flock"), refetchOnWindowFocus: false });
  const refresh = () => query.invalidateQueries({ queryKey: ["ssh-connections"] });
  const createRpc = useRpc(rpc.create), integrateRpc = useRpc(rpc.integrate);
  const create = useMutation({ mutationFn: createRpc, onSuccess: async value => { setSelected(value.id); setAdding(false); setNotice(value.configMatches ? "Connection saved; alias configuration verified." : "Connection saved. Set up the managed Include and check the connection before using the alias."); await refresh(); } });
  const install = useMutation({ mutationFn: integrateRpc, onSuccess: async value => { setConsent(false); const checks = value.configChecks ?? []; setNotice(checks.length ? checks.map(check => `${check.alias}: ${check.ok ? "effective SSH configuration verified" : "Include missing or SSH configuration conflicts"}`).join("\n") : value.integration === "present" ? "Managed Include is present. Add a connection to verify the effective config." : "The existing SSH config has not been changed. Follow the Include instructions."); await refresh(); } });
  const text = { color: theme.colors.foreground };
  const item = items.data?.items.find(i => i.id === selected);
  const environment = env.data;
  const error = env.error || items.error || create.error || install.error;
  return <ScrollView style={{ backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 14 : 24, gap: 13 }} keyboardShouldPersistTaps="handled">
    <Text style={[text, { fontSize: 22, fontWeight: "bold" }]}>SSH Connections</Text>
    {environment && <Text selectable style={text}>Selected daemon: {host.label} ({environment.hostname}){"\n"}Unix user: {environment.user}{"\n"}Home: {environment.home}</Text>}
    <Text style={text}>Processes and agents running as this Unix user can use or read these keys. Access has the rights of the remote user; it is not read-only. A provider sandbox can still block SSH.</Text>
    {environment && !environment.supported && <Text style={text}>This plugin requires a Linux daemon.</Text>}
    {!!environment?.missing.length && <Text style={text}>Missing daemon commands: {environment.missing.join(", ")}. The plugin does not install them.</Text>}
    {!!environment?.issue && <Text style={text}>{environment.issue}</Text>}
    {environment?.supported && !environment.missing.length && <>
      <Text style={text}>Managed Include: {environment.integration}. A successful connection check verifies more than the presence of the Include.</Text>
      {environment.integration === "absent" && !consent && <Button theme={theme} label="Set up OpenSSH Include…" onPress={() => setConsent(true)} />}
      {consent && <View style={{ gap: 8 }}>
        <Text style={text}>Allow the plugin to add only its marked Include at the top of ~/.ssh/config? If a config already exists, it will make a private backup.</Text>
        <Text selectable style={text}>{environment.include}</Text>
        <Button theme={theme} label="Allow adding the Include" disabled={install.isPending} onPress={() => install.mutate({ allowEdit: true })} />
        <Button theme={theme} label="Cancel" disabled={install.isPending} onPress={() => setConsent(false)} />
      </View>}
      {(environment.integration === "manual" || environment.integration === "conflict") && <View style={{ gap: 8 }}>
        <Text style={text}>The plugin will not rewrite this SSH config. Add the Include at the top level, before Host or Match blocks, in your configuration source. Resolve duplicate or edited markers manually.</Text>
        {!!environment.include && <Text selectable style={text}>{environment.include}</Text>}
        <Button theme={theme} label="Recheck Include without changing config" disabled={install.isPending} onPress={() => install.mutate({ allowEdit: false })} />
      </View>}
      {!adding && <Button theme={theme} label="Add connection" onPress={() => { setAdding(true); setSelected(undefined); setNotice(""); }} />}
    </>}
    {adding && <ConnectionForm theme={theme} busy={create.isPending} onSave={fields => create.mutate(fields)} onCancel={() => setAdding(false)} />}
    {items.data?.items.map(row => <View key={row.id} style={{ borderColor: theme.colors.border, borderWidth: 1, borderRadius: 6, padding: 10, gap: 6 }}>
      <Text selectable style={text}>{row.alias} • {row.user} @ {row.host}, port {row.port}{"\n"}{row.fingerprint}{"\n"}{statusText(row)}</Text>
      <Button theme={theme} label={row.id === selected ? "Close details" : "Open details, check or remove"} onPress={() => { setSelected(row.id === selected ? undefined : row.id); setAdding(false); setNotice(""); }} />
      <Button theme={theme} label="Copy SSH command" onPress={() => void copyText(`ssh ${row.alias}`).then(() => setNotice("SSH command copied."), () => setNotice(`Clipboard unavailable. Command: ssh ${row.alias}`))} />
      {item?.id === row.id && <Card key={item.id} theme={theme} item={item} refresh={refresh} removeSelection={() => setSelected(undefined)} notice={setNotice} />}
    </View>)}
    {!!notice && <Text selectable style={text}>{notice}</Text>}
    {!!error && <Text selectable style={text}>{error.message}</Text>}
  </ScrollView>;
}
