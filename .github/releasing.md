# Publier Synapse pour macOS

## Releases GitHub

GitHub Actions vérifie chaque pull request vers `main` et chaque push sur `main`. Après un push réussi, `semantic-release` calcule la version à partir des commits depuis le dernier tag `vX.Y.Z`. Un `fix:` déclenche un correctif, un `feat:` une version mineure et une note `BREAKING CHANGE:` une version majeure. En cas de fusion par squash, utiliser ce préfixe dans le titre de la pull request. Les commits de documentation ou de CI seuls ne déclenchent pas de release.

Le numéro calculé est injecté dans le build Tauri. Après vérification de la signature, de la version et de l’architecture du paquet, GitHub publie le DMG Apple Silicon et son fichier `.sha256` dans **Releases**. Les premières versions sont signées ad hoc pour les tests.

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
