import { Text, View } from "react-native";
import type { Connection, Fingerprint } from "../shared/contracts";
import { Button, type Theme } from "./connection-form";

export function HostKeyConfirmation({ item, keys, busy, theme, onTrust, onCancel }: { item: Connection; keys: Fingerprint[]; busy: boolean; theme: Theme; onTrust: () => void; onCancel: () => void }) {
  const text = { color: theme.colors.foreground };
  const replacing = item.trusted.length > 0;
  return <View style={{ gap: 8 }}>
    <Text style={[text, { fontWeight: "bold" }]}>{replacing ? "Server keys changed" : "Verify server fingerprints"}: {item.host}, port {item.port}</Text>
    <Text style={text}>These are SSH server fingerprints, not your access key. The network scan does not authenticate the server. Compare every offered fingerprint with a trusted source, such as the provider console. Do not continue if any differ.</Text>
    {replacing && <Text selectable style={text}>Previously trusted:{"\n"}{item.trusted.map(k => `${k.algorithm} ${k.fingerprint}`).join("\n")}</Text>}
    <Text selectable style={text}>Offered:{"\n"}{keys.map(k => `${k.algorithm} ${k.fingerprint}`).join("\n")}</Text>
    <Button theme={theme} label={replacing ? "I verified them — replace trusted keys" : "I verified them — trust these keys"} disabled={busy} onPress={onTrust} />
    <Button theme={theme} label="Cancel" disabled={busy} onPress={onCancel} />
  </View>;
}
