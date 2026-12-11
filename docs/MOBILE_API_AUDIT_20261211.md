# Audit mobile et API â€” 11 dÃ©cembre 2026

## PÃ©rimÃ¨tre et mÃ©thode

Examen des appels du mobile, routes rÃ©ellement montÃ©es dans Express, contrats partagÃ©s, schÃ©mas de validation API, droits et contextes. ContrÃ´le automatique des 182 rÃ©fÃ©rences mobile/partagÃ©es sur 76 fichiers sources face aux 310 endpoints montÃ©s : aucun endpoint absent. Ce contrÃ´le vÃ©rifie les chemins, paramÃ¨tres et mÃ©thodes HTTP ; il ne remplace pas lâ€™exÃ©cution des fonctionnalitÃ©s.

La recette complÃ©mentaire utilise le vÃ©ritable transport mobile, ses parseurs de profil, une API HTTP locale et MySQL 8.4.13 sur une base dÃ©diÃ©e se terminant par `_test`. Douze profils sont exercÃ©s : administrateur global, administrateur entreprise, responsable agence, employÃ© agence, gestionnaire stock, livreur agence, livreur entreprise, propriÃ©taire boutique, responsable boutique, employÃ© boutique, client et utilisateur sans affiliation. Chaque contexte disponible est sÃ©lectionnÃ© : entreprise, agence, identitÃ© boutique et collaboration boutique/entreprise selon les droits.

La matrice ciblÃ©e a effectuÃ© 605 requÃªtes HTTP et rÃ©ussi ses 30 vÃ©rifications. Elle couvre profils/sessions, changement de contexte, commandes, livraisons, stocks, produits, personnel/agences, partenaires, finances, abonnements, rapports, notifications et appareils selon les autorisations. Les essais client comprennent les commandes personnelles, leur dÃ©tail et le code de rÃ©ception. Toutes les commandes gÃ©nÃ©rÃ©es par les formulaires partagÃ©s de livraison et de finance sont aussi comparÃ©es aux schÃ©mas API rÃ©els. La suite mÃ©tier complÃ¨te couvre les mutations et la sÃ©curitÃ© indÃ©pendamment des Ã©crans.

## Ã‰carts trouvÃ©s et corrections

| Ã‰cart | Correction |
| --- | --- |
| Le menu personnel dâ€™une boutique ouvrait le tableau de bord au lieu des paramÃ¨tres du compte. | Routage explicite vers `/parametres` et `/profil`, y compris les liens profonds sans organisation sÃ©lectionnÃ©e. |
| Des entrÃ©es de menu mobile aboutissaient Ã  des Ã©crans gÃ©nÃ©riques sans fonctionnalitÃ© native implÃ©mentÃ©e. | Le menu propose les modules mobiles effectivement implÃ©mentÃ©s. Les outils de gestion restants sont indiquÃ©s comme disponibles sur le portail Web. Les fonctionnalitÃ©s Web ne sont pas supprimÃ©es. |
| Lâ€™inscription et la rÃ©vocation des notifications Ã©taient proposÃ©es aux clients et comptes sans espace, mais lâ€™API exigeait `workspace.access`. | Les routes strictement personnelles `/delivery-devices` et `/delivery-devices/revoke` exigent une session valide sans imposer de rÃ´le professionnel. Les autres routes de livraison conservent leurs permissions. Le rattachement au compte et Ã  la session est vÃ©rifiÃ© cÃ´tÃ© serveur. Les tests refusent lâ€™appropriation du jeton dâ€™autrui et vÃ©rifient quâ€™on ne rÃ©voque pas son appareil. |
| Absence de suppression de compte dans les paramÃ¨tres mobiles. | Parcours complet mobile, endpoint transactionnel authentifiÃ© et page Web complÃ©mentaire. Voir ACCOUNT_DELETION.md. |
| Huit versions natives nâ€™Ã©taient plus alignÃ©es sur la matrice SDK 58 actuelle. | Expo 58.1.2, React Native 0.88.2 et dÃ©pendances recommandÃ©es ; aucune exclusion des contrÃ´les de compatibilitÃ©. |
| Alertes rÃ©centes sur des dÃ©pendances de lâ€™API et de lâ€™outillage mobile. | Versions corrigÃ©es de minimatch 11.0.8 et cross-spawn 7.1.1 ; API : effect 3.22.1 et unzipper 0.12.4. Verrous npm mis Ã  jour, pas de rÃ©trogradation automatique dâ€™ExcelJS. |

## Suppression de compte

Suppression rÃ©servÃ©e au compte connectÃ©, mot de passe actuel obligatoire, corps strict et confirmation SUPPRIMER, limitation par compte, protection CSRF Web. Les affiliations sont dÃ©sactivÃ©es, sessions/appareils/jetons effacÃ©s, inscriptions et coordonnÃ©es dâ€™invitation nettoyÃ©es, notifications en attente annulÃ©es, profil anonymisÃ©. Un autre administrateur global actif doit exister avant la suppression du dernier gestionnaire. Les commandes et Ã©critures financiÃ¨res conservent leurs identifiants historiques. Le nouvel utilisateur dâ€™une ancienne adresse ne rÃ©cupÃ¨re pas ces commandes. Les durÃ©es de conservation dÃ©pendent de la politique juridique et opÃ©rationnelle Ã  publier.

## VÃ©rifications

- API : 96 tests unitaires rÃ©ussis, dont contrats de routes, commandes partagÃ©es et suppression HTTP Web/mobile.
- Mobile : 37 tests unitaires rÃ©ussis ; types application/tests et lint rÃ©ussis.
- Web : 51 tests rÃ©ussis, compilation et lint rÃ©ussis.
- API : types, lint et compilation rÃ©ussis.
- Expo : compatibilitÃ© des dÃ©pendances rÃ©ussie, Doctor 20/20.
- Matrice HTTP mobile/MySQL ciblÃ©e : 30/30, 12 acteurs, 605 requÃªtes.
- RÃ©gression MySQL complÃ¨te et export Android/iOS/Web : rÃ©sultats finaux Ã  complÃ©ter aprÃ¨s les commandes en cours.

Les preuves dÃ©taillÃ©es restent dans `.local-preserved/mobile-api-*` et `.local-preserved/mobile-api-contracts/` ; les fichiers privÃ©s et identifiants de recette ne sont pas livrÃ©s.

## Limites et mise en production

Lâ€™absence dâ€™endpoint manquant et la rÃ©ussite des tests ne garantissent pas lâ€™absence de tout bug. Les opÃ©rations matÃ©rielles (camÃ©ra, notifications reÃ§ues sur appareil, coffre sÃ©curisÃ© natif) et les parcours tactiles sur de vrais appareils Android/iOS ne sont pas certifiÃ©s par ces tests HTTP ou par les exports. Le navigateur intÃ©grÃ© nâ€™a pas pu Ãªtre attachÃ© pendant cette session ; aucune validation visuelle non rÃ©alisÃ©e nâ€™est revendiquÃ©e.

Certains outils de gestion restent des fonctionnalitÃ©s du portail Web. Ils ne sont plus prÃ©sentÃ©s comme des Ã©crans mobiles opÃ©rationnels. Les services tiers rÃ©els (paiement, envoi de SMS/push) ne sont pas sollicitÃ©s avec des comptes de production.

La protection temporaire picomatch existante dans lâ€™API/Web expire le 18 dÃ©cembre 2026. Elle nâ€™est pas prolongÃ©e par cet audit. Les alertes rÃ©siduelles seront prÃ©cisÃ©es avec les rÃ©sultats finaux. AprÃ¨s dÃ©ploiement, dÃ©clarer lâ€™URL publique HTTPS `/suppression-compte` dans Google Play Console et vÃ©rifier la politique de conservation. Aucune soumission aux stores, aucun push et aucun dÃ©ploiement effectuÃ©s.

## Sources des correctifs

- [cross-spawn](https://github.com/advisories/GHSA-w3gc-668g-rf8f)
- [Effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw)
- [unzipper](https://github.com/advisories/GHSA-2756-j7rr-9464)
- [minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4)
- [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/)
