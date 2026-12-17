import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { listRpc, prepareRpc, connectRpc, authorRpc, setAuthorRpc, checkRpc, removeRpc } from "../shared/repositories";

type Item = { id: string; url: string; path: string; publicKey: string; fingerprint: string; status: "pending" | "connected" };
type Theme = PluginScreenProps["theme"];
function Button({ label, onPress, theme, disabled = false }: { label: string; onPress: () => void; theme: Theme; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={{ backgroundColor: theme.colors.accent, padding: 12, borderRadius: 6, opacity: disabled ? 0.5 : 1 }}><Text style={{ color: theme.colors.accentForeground }}>{label}</Text></Pressable>;
}
function Input({ value, onChangeText, placeholder, theme }: { value: string; onChangeText: (value: string) => void; placeholder: string; theme: Theme }) {
  return <TextInput accessibilityLabel={placeholder} value={value} onChangeText={onChangeText} autoCapitalize="none" autoCorrect={false} placeholder={placeholder} placeholderTextColor={theme.colors.foregroundMuted} style={{ color: theme.colors.foreground, borderColor: theme.colors.border, borderWidth: 1, padding: 12, borderRadius: 6 }} />;
}
function Details({ item, theme, refresh, onRemoved }: { item: Item; theme: Theme; refresh: () => Promise<unknown>; onRemoved: () => void }) {
  const connect = useRpc(connectRpc), getAuthor = useRpc(authorRpc), setAuthor = useRpc(setAuthorRpc), check = useRpc(checkRpc), remove = useRpc(removeRpc);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteCheckout, setDeleteCheckout] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [notice, setNotice] = useState("");
  const author = useQuery({ queryKey: ["git-connect-author", item.id], queryFn: () => getAuthor({ id: item.id }), enabled: item.status === "connected", staleTime: 0 });
  useEffect(() => { if (author.data) { setName(author.data.name); setEmail(author.data.email); } }, [author.data]);
  const finish = useMutation({ mutationFn: connect, onSuccess: async () => { setNotice("Repository connected and workspace opened."); await refresh(); } });
  const save = useMutation({ mutationFn: setAuthor, onSuccess: (value) => { setName(value.name); setEmail(value.email); setNotice("Git author saved in this repository only."); } });
  const verify = useMutation({ mutationFn: check, onSuccess: (value) => setNotice(value.message) });
  const erase = useMutation({ mutationFn: remove, onSuccess: async result => { onRemoved(); await refresh(); setNotice(result.deletedCheckout ? "Connection and checkout removed. Revoke the deploy key at the provider." : "Connection removed. Checkout kept; revoke the deploy key at the provider."); } });
  const busy = finish.isPending || save.isPending || verify.isPending || erase.isPending;
  const text = { color: theme.colors.foreground };
  const title = [text, { fontWeight: "bold" as const, fontSize: 18 }];
  const authorProvided = !!name.trim() || !!email.trim();
  const authorValid = !!name.trim() && !!email.trim();
  const error = finish.error || save.error || verify.error || erase.error || author.error;
  async function copy() { try { await copyText(item.publicKey); setNotice("Public key copied."); } catch { setNotice("Copy failed. Select the key and copy it manually."); } }
  function openFingerprints() { const link = item.url.includes("github.com") ? "https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints" : "https://docs.gitlab.com/user/gitlab_com/#ssh-host-keys-fingerprints"; void Linking.openURL(link).catch(() => setNotice("Could not open the link.")); }
  return <View style={{ gap: 12 }}>
    <Text style={title}>{item.status === "pending" ? "1. Add the deploy key" : "Connection details"}</Text>
    <Text selectable style={text}>Repository: {item.url}{"\n"}Status: {item.status}{"\n"}Checkout: {item.path}</Text>
    <Text style={text}>Public key (add it in your repository settings; enable write access only if needed):</Text>
    <Text selectable style={text}>{item.publicKey}</Text>
    <Button label="Copy public key" onPress={() => { void copy(); }} theme={theme} disabled={busy} />
    <Text style={title}>{item.status === "pending" ? "2. Verify the SSH server" : "Pinned SSH server fingerprint"}</Text>
    {item.status === "pending" && <Text style={text}>Compare this Ed25519 fingerprint with the provider's official documentation. Do not continue if they differ.</Text>}
    <Text selectable style={text}>{item.fingerprint}</Text>
    {item.status === "pending" && <><Button label="Open official fingerprints" onPress={openFingerprints} theme={theme} disabled={busy} /><Button label={confirmed ? "✓ Fingerprint matches" : "Confirm fingerprint matches"} onPress={() => setConfirmed(!confirmed)} theme={theme} disabled={busy} /></>}
    <Text style={title}>{item.status === "pending" ? "3. Git author (optional)" : "Git author"}</Text>
    <Text style={text}>{item.status === "pending" ? "Enter both fields to set the author for this repository only, or leave both blank to use Git defaults." : "These are the effective Git author values, including inherited defaults. Saving sets both values in this repository's local Git config; global settings are not changed."}</Text>
    {author.isLoading && item.status === "connected" && <Text style={text}>Loading Git author…</Text>}
    <Input value={name} onChangeText={setName} placeholder="Git author name" theme={theme} />
    <Input value={email} onChangeText={setEmail} placeholder="Git author email" theme={theme} />
    {item.status === "connected" && <Button label={save.isPending ? "Saving…" : "Save Git author"} onPress={() => { setNotice(""); save.mutate({ id: item.id, name, email }); }} theme={theme} disabled={busy || !authorValid || author.isLoading || !!author.error} />}
    <Button label={finish.isPending ? "Opening…" : item.status === "connected" ? "Open workspace" : "Connect repository"} onPress={() => { setNotice(""); finish.mutate({ id: item.id, fingerprint: item.fingerprint, ...(item.status === "pending" && authorProvided ? { author: { name, email } } : {}) }); }} theme={theme} disabled={busy || (item.status === "pending" && (!confirmed || (authorProvided && !authorValid)))} />
    {item.status === "connected" && <Button label={verify.isPending ? "Checking…" : "Check repository access"} onPress={() => { setNotice(""); verify.mutate({ id: item.id }); }} theme={theme} disabled={busy} />}
    <Text style={title}>Remove connection</Text>
    <Text style={text}>Removing the connection deletes its private key and pinned host key, but does not revoke the deploy key on GitHub/GitLab or remove the Paseo project. Existing checkouts and worktrees will no longer be able to use this key. Revoke the deploy key in the provider's settings.</Text>
    {!deleting ? <Button label="Remove connection…" onPress={() => setDeleting(true)} theme={theme} disabled={busy} /> : <View style={{ gap: 10 }}>
      <Button label={deleteCheckout ? "✓ Also delete checkout" : "Keep checkout (tap to also delete it)"} onPress={() => setDeleteCheckout(!deleteCheckout)} theme={theme} disabled={busy} />
      {deleteCheckout && <Text style={text}>The checkout at {item.path}, including uncommitted and untracked files, will be permanently deleted. Linked worktrees must be removed first. Paseo projects and workspaces are not removed.</Text>}
      <Text style={text}>Type DELETE to confirm. This cannot be undone.</Text>
      <Input value={confirmation} onChangeText={setConfirmation} placeholder="Type DELETE" theme={theme} />
      <Button label={erase.isPending ? "Removing…" : "Permanently remove connection"} onPress={() => { setNotice(""); erase.mutate({ id: item.id, deleteCheckout, confirmation: "DELETE" }); }} theme={theme} disabled={busy || confirmation !== "DELETE"} />
      <Button label="Cancel removal" onPress={() => { setDeleting(false); setConfirmation(""); setDeleteCheckout(false); }} theme={theme} disabled={busy} />
    </View>}
    {!!notice && <Text style={text}>{notice}</Text>}
    {!!error && <Text selectable style={text}>Error: {error.message}</Text>}
  </View>;
}
export function GitConnect({ theme, layout }: PluginScreenProps) {
  const list = useRpc(listRpc), prepare = useRpc(prepareRpc);
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const items = useQuery({ queryKey: ["git-connect-repositories"], queryFn: () => list({}) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["git-connect-repositories"] });
  const create = useMutation({ mutationFn: prepare, onSuccess: async d => { setSelected(d.id); setNotice(""); await refresh(); } });
  const active = items.data?.items.find(i => i.id === selected);
  const text = { color: theme.colors.foreground };
  return <ScrollView style={{ backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 16 : 24, gap: 14 }} keyboardShouldPersistTaps="handled">
    <Text style={[text, { fontSize: 22, fontWeight: "bold" }]}>Connect a private Git repository</Text>
    <Text style={text}>Keys and code are created on the host selected in this screen. Supports GitHub and GitLab SSH URLs.</Text>
    <Input value={url} onChangeText={setUrl} placeholder="git@github.com:owner/repo.git" theme={theme} />
    <Button label={create.isPending ? "Generating…" : "Generate deploy key"} onPress={() => create.mutate({ url: url.trim() })} theme={theme} disabled={create.isPending || !url.trim()} />
    {items.isLoading && <Text style={text}>Loading…</Text>}
    {items.data && items.data.items.length > 0 && <Text style={[text, { fontWeight: "bold" }]}>Repositories on this host</Text>}
    {items.data?.items.map(item => <Pressable key={item.id} onPress={() => { setSelected(item.id); setNotice(""); }} accessibilityRole="button" style={{ padding: 10, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6 }}><Text style={text}>{item.url} — {item.status}{item.id === selected ? " ✓" : ""}</Text></Pressable>)}
    {active && <Details key={active.id} item={active} theme={theme} refresh={refresh} onRemoved={() => { setSelected(null); setNotice("Connection removed. Revoke the deploy key at the provider."); }} />}
    {!!notice && <Text style={text}>{notice}</Text>}
    {!!(create.error || items.error) && <Text selectable style={text}>Error: {(create.error || items.error)?.message}</Text>}
    <Text style={{ color: theme.colors.foregroundMuted }}>The key is accessible to processes with the daemon user's file permissions, including agents.</Text>
  </ScrollView>;
}
