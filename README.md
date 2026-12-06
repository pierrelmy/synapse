<img src="public/synapse.png" alt="Logo de Synapse" width="72" height="72">

# Synapse

Application macOS de gestion de projets, de cours et de documents, conçue pour fonctionner hors ligne. Synapse est développée avec Tauri, React, TypeScript et Rust.

## Fonctionnalités

- **Planification** : projets, tâches, dépendances, jalons et rappels, avec des vues calendrier, Kanban et Gantt.
- **Documents** : notes Markdown, pièces jointes, tags et aperçus hors ligne.
- **Suivi des cours** : séances récurrentes, évaluations avec affichage au calendrier, notes pondérées, simulation et bilan de session.
- **Recherche rapide** : accès aux projets, tâches, documents, cours, sessions et évaluations depuis la palette de commandes (`⌘ K`).

## Développement

Le paquet macOS cible les Mac Apple Silicon sous macOS 14.5 ou version ultérieure. Installer Node.js avec npm, Rust et les outils en ligne de commande de Xcode, puis lancer depuis la racine du dépôt :

```sh
npm ci
npm run tauri dev
```

Pour vérifier le frontend et le code Rust :

```sh
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Les versions macOS sont disponibles dans [GitHub Releases](https://github.com/pierrelmy/synapse/releases). Le processus de publication est décrit dans le [guide des releases](.github/releasing.md).

## Données et sauvegardes

La base SQLite et les pièces jointes restent dans `~/Library/Application Support/com.pierre.tauri-app/` pour les installations existantes. La page **Réglages → Sauvegardes** exporte les nouvelles archives au format `.synapsebackup` et restaure aussi les archives `.nexusbackup`.

## Licence

Synapse peut être utilisé, modifié et partagé gratuitement pour un usage personnel. La revente et l’utilisation professionnelle sont interdites. [Voir la licence](LICENSE).
