import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { api, clearAuthMemory } from "../auth/client";
import { AccountLayout } from "../layouts/AccountLayout";
import { PasswordInput } from "../auth/PasswordInput";

export function AccountDeletionPage() {
  const auth = useAuth();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const lock = useRef(false);
  async function remove() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api("/auth/me", { method: "DELETE", body: JSON.stringify({ password, confirmation }) });
      setPassword("");
      setDone(true);
      clearAuthMemory();
      window.dispatchEvent(new Event("dnd-session-invalid"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "La suppression n’est pas confirmée.");
    } finally { lock.current = false; setBusy(false); }
  }
  return <AccountLayout><section className="entry-card auth-card">
    <p className="eyebrow">DND Delivery · Gestion du compte</p>
    <h1>Supprimer mon compte</h1>
    {done ? <p role="status">Votre compte a été supprimé. Toutes vos sessions ont été fermées.</p> : <>
      <p>Cette action est définitive. Votre profil personnel, vos identifiants de connexion et vos inscriptions en attente seront effacés. Vous perdrez vos accès professionnels et votre espace client.</p>
      <p>Les historiques de commandes, livraisons, règlements et de sécurité nécessaires au suivi des opérations sont conservés. Ils peuvent contenir les coordonnées nécessaires à la livraison ou à la justification des règlements. Les données de l’entreprise ou de la boutique sont conservées.</p>
      {auth.state === "loading" ? <p role="status">Vérification de la session…</p> : auth.state !== "authenticated" ? <>
        <p>Connectez-vous au compte concerné, puis revenez sur cette page pour confirmer sa suppression. Vous pouvez effectuer cette démarche sans réinstaller l’application mobile.</p>
        <Link to="/connexion">Me connecter</Link>
        {auth.error && <p role="alert">{auth.error}</p>}
      </> : <form className="auth-form" onSubmit={e => { e.preventDefault(); void remove(); }}>
        <p>Compte concerné : {auth.profile?.user.email}</p>
        <PasswordInput id="delete-password" label="Mot de passe actuel" value={password} onChange={setPassword} autoComplete="current-password" />
        <label className="auth-field">Saisissez SUPPRIMER pour confirmer<input value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="off" required disabled={busy} /></label>
        {error && <p role="alert">{error}</p>}
        <button className="button" type="submit" disabled={busy || !password || confirmation !== "SUPPRIMER"}>{busy ? "Suppression en cours…" : "Supprimer définitivement mon compte"}</button>
      </form>}
    </>}
    <Link to="/">Retour à l’accueil</Link>
  </section></AccountLayout>;
}
