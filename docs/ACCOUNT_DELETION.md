# Suppression de compte — 11 décembre 2026

## Parcours

Dans le mobile, ouvrir Paramètres > Supprimer mon compte. L’accès existe aussi depuis Mes commandes et Mes organisations, sans affiliation professionnelle. Le formulaire demande le mot de passe actuel et le texte SUPPRIMER, puis une confirmation explicite.

La page Web publique `/suppression-compte` permet de réaliser la même démarche sans réinstaller le mobile. Elle explique les effets, demande de se connecter et propose la suppression du compte connecté. Après déploiement, renseigner son URL HTTPS publique dans la rubrique de suppression de compte de Google Play Console. L’URL locale de recette ne convient pas à cette déclaration.

## Contrat et protection

`DELETE /api/auth/me`, corps `{ "password": "…", "confirmation": "SUPPRIMER" }`, réponse 204. Session authentifiée obligatoire, jeton Bearer mobile ou cookies Web avec CSRF. Aucun identifiant de compte cible n’est accepté. Limitation à cinq demandes par compte et par heure. Vérification du mot de passe dans une transaction sérialisée avec verrouillage de l’utilisateur. Le dernier administrateur global doit désigner un autre administrateur actif disposant des droits de gestion et d’accès à l’espace.

Le serveur remplace le profil par une identité technique supprimée, efface le téléphone, rend le mot de passe inutilisable et désactive les affiliations et le profil livreur. Il efface toutes les sessions, appareils et jetons de récupération, les inscriptions client en attente, révoque les invitations en attente et anonymise leurs coordonnées. Les notifications liées au compte sont nettoyées et les envois en attente annulés. Les traces d’authentification liées au compte perdent l’adresse tentée et l’empreinte IP. L’administration voit l’événement « Compte supprimé » avec l’identifiant conservé.

Les identifiants internes restent pour l’intégrité des commandes, livraisons, règlements et journaux. Les données métier et coordonnées nécessaires au suivi des opérations peuvent être conservées : ce périmètre est expliqué avant la confirmation. Aucune entreprise, boutique, livraison ou écriture financière n’est supprimée. Une nouvelle inscription avec l’ancienne adresse ne récupère pas les commandes liées à l’ancien identifiant.

Les durées légales de conservation et la politique de confidentialité doivent correspondre à l’exploitation et au pays de déploiement. Ce changement ne définit pas de durée juridique universelle et ne constitue pas une validation des boutiques Apple ou Google.

## Validation

Tests HTTP mobile et Web : refus sans session, refus CSRF, corps strict, confirmation obligatoire, mot de passe erroné, suppression réussie et invalidation des sessions. Recette sur MySQL et transport mobile réel pour douze profils, avec contrôle des appareils, jetons, invitations, notifications et historiques préservés.

Références : [Apple](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion), [Google Play](https://support.google.com/googleplay/android-developer/answer/13327111).
