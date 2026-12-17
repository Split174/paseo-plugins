import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { Fields } from "../shared/contracts";

export type Theme = PluginScreenProps["theme"];
export function Button({ theme, label, onPress, disabled }: { theme: Theme; label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={{ backgroundColor: theme.colors.accent, opacity: disabled ? 0.5 : 1, padding: 11, borderRadius: 6 }}><Text style={{ color: theme.colors.accentForeground }}>{label}</Text></Pressable>;
}
export function ConnectionForm({ initial, theme, busy, onSave, onCancel }: { initial?: Fields; theme: Theme; busy: boolean; onSave: (fields: Fields) => void; onCancel: () => void }) {
  const [alias, setAlias] = useState(initial?.alias ?? "");
  const [host, setHost] = useState(initial?.host ?? "");
  const [port, setPort] = useState(String(initial?.port ?? 22));
  const [user, setUser] = useState(initial?.user ?? "agent-check");
  const prefix = alias.toLowerCase().startsWith("paseo-") ? alias.toLowerCase() : `paseo-${alias.toLowerCase()}`;
  const text = { color: theme.colors.foreground };
  const valid = /^paseo-[a-z0-9][a-z0-9-]{0,56}$/.test(prefix) && !!host.trim() && /^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535 && !!user.trim();
  return <View style={{ gap: 8 }}>
    <Text style={[text, { fontWeight: "bold" }]}>{initial ? "Edit connection" : "Add connection"}</Text>
    {([
      ["Alias", alias, setAlias, "vps-1", 64], ["Host", host, setHost, "DNS, IPv4 or IPv6", 253],
      ["Port", port, setPort, "22", 5], ["User", user, setUser, "agent-check", 64],
    ] as const).map(([label, value, change, placeholder, maxLength]) => <View key={label} style={{ gap: 3 }}>
      <Text style={text}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={change} maxLength={maxLength} editable={!busy} keyboardType={label === "Port" ? "number-pad" : "default"} placeholder={placeholder} placeholderTextColor={theme.colors.foregroundMuted} autoCapitalize="none" autoCorrect={false} style={[text, { borderColor: theme.colors.border, borderWidth: 1, borderRadius: 6, padding: 10 }]} />
    </View>)}
    <Text style={text}>Final alias: {prefix}</Text>
    {user.trim() === "root" && <Text style={text}>Warning: a root login grants full control of the remote system. Prefer a separate limited account.</Text>}
    <Button theme={theme} label={busy ? "Saving…" : initial ? "Save changes" : "Create connection and key"} disabled={busy || !valid} onPress={() => onSave({ alias: prefix, host: host.trim(), port: Number(port), user: user.trim() })} />
    <Button theme={theme} label="Cancel" disabled={busy} onPress={onCancel} />
  </View>;
}
