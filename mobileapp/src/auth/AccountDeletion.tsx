import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useAuth } from "./AuthProvider";
import { Button, Card, Confirm, Input, ui } from "../design/ui";

export function AccountDeletion() {
  const auth = useAuth();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function remove() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await auth.deleteAccount(password);
    } catch (e) {
      setError(e instanceof Error ? e.message : "La suppression n’est pas confirmée. Réessayez après avoir vérifié votre connexion.");
      setOpen(false);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <Card><View style={ui.stack}>
    <Text role="heading" style={ui.sectionTitle}>Supprimer mon compte</Text>
    <Text style={ui.body}>Cette action est définitive. Votre profil personnel sera effacé et toutes vos sessions et notifications sur vos appareils seront révoquées. Vous perdrez vos accès professionnels et votre espace client.</Text>
    <Text style={ui.body}>Les historiques de commandes, livraisons, règlements et de sécurité nécessaires au suivi des opérations sont conservés. Ils peuvent contenir les coordonnées nécessaires à la livraison ou à la justification des règlements. Les données de l’entreprise ou de la boutique sont conservées.</Text>
    <Input label="Mot de passe actuel" secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="current-password" textContentType="password" maxLength={128}
      value={password} onChangeText={setPassword} editable={!busy} />
    <Input label="Saisissez SUPPRIMER pour confirmer" autoCapitalize="characters" autoCorrect={false}
      value={confirmation} onChangeText={setConfirmation} editable={!busy} />
    {!!error && <Text role="alert" style={ui.error}>{error}</Text>}
    <Button danger title="Supprimer définitivement mon compte" disabled={!password || confirmation !== "SUPPRIMER"}
      busy={busy} onPress={() => setOpen(true)} />
    <Confirm open={open} busy={busy} onClose={() => { if (!busy) setOpen(false); }}
      onConfirm={() => void remove()} title="Confirmer la suppression définitive"
      description={`Vous allez supprimer le compte ${auth.profile?.user.email ?? ""}. Cette action est irréversible.`} />
  </View></Card>;
}
