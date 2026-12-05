# Publier Synapse pour macOS

## Releases GitHub

GitHub Actions vérifie chaque pull request vers `main` et chaque push sur `main`. Après un push réussi, `semantic-release` calcule la version à partir des commits depuis le dernier tag `vX.Y.Z`. Un `fix:` déclenche un correctif, un `feat:` une version mineure et une note `BREAKING CHANGE:` une version majeure. En cas de fusion par squash, utiliser ce préfixe dans le titre de la pull request. Les commits de documentation ou de CI seuls ne déclenchent pas de release.

Le numéro calculé est injecté dans le build Tauri. Après vérification de la signature, de la version et de l’architecture du paquet, GitHub publie le DMG Apple Silicon, son fichier `.sha256`, l’archive de mise à jour signée et `latest.json` dans **Releases**. Les premières versions sont signées ad hoc pour les tests.

Si le téléversement échoue après la création du tag, lancer **Reprendre une release macOS** depuis `main` avec l’identifiant de l’exécution CI en échec. La reprise vérifie le commit et le SHA-256 et réutilise le DMG conservé pendant 14 jours. Si le tag n’existe pas, relancer la CI d’origine.

Pour produire et vérifier le même paquet localement, lancer `bash scripts/release/build-macos.sh 0.1.1` depuis la racine après `npm ci`. Le DMG et sa somme de contrôle se trouvent dans `release-out/`.

## Distribution publique

Pour une distribution publique hors App Store, utiliser un certificat **Developer ID Application**. Dans l’environnement GitHub Actions `macos-release`, ajouter les secrets suivants avant de régler la variable `MACOS_SIGNING_MODE` sur `developer-id`.

| Secret | Valeur |
| --- | --- |
| `APPLE_SIGNING_IDENTITY` | Nom complet du certificat Developer ID Application |
| `APPLE_CERTIFICATE` | Certificat et clé privée exportés en `.p12` et encodés en Base64 |
| `APPLE_CERTIFICATE_PASSWORD` | Mot de passe du `.p12` |
| `APPLE_API_KEY`, `APPLE_API_ISSUER` | Identifiants de la clé App Store Connect |
| `APPLE_NOTARY_KEY` | Contenu de la clé privée `.p8` |

Dans ce mode, la publication exige un ticket de notarisation valide sur le DMG et une évaluation Gatekeeper réussie pour l’application qu’il contient. [Signature et notarisation dans Tauri](https://v2.tauri.app/distribute/sign/macos/)

## Mises à jour intégrées

L’onglet **Mise à jour** consulte le `latest.json` public de GitHub Releases au démarrage. Il récupère les notes des versions intermédiaires quand il est ouvert. Pour activer cette fonction sur une installation existante, installer une première fois le DMG d’une version qui inclut l’onglet.

La clé privée de l’updater est conservée dans le secret `TAURI_SIGNING_PRIVATE_KEY` de l’environnement `macos-release`. Pour une clé chiffrée, ajouter `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Conserver une copie sécurisée de la clé privée pour pouvoir signer les prochaines versions. La clé publique correspondante se trouve dans `src-tauri/tauri.macos.conf.json`. [Signature des mises à jour Tauri](https://v2.tauri.app/plugin/updater/#signing-updates)
