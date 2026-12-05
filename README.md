<img src="public/synapse.png" alt="Logo de Synapse" width="96" height="96">

# Synapse

Synapse réunit le suivi des projets et des cours dans une application macOS utilisable hors ligne. L’application est développée avec Tauri, React, TypeScript et Rust.

## Fonctionnalités

- **Projets et planning** — Tâches, sous-tâches et jalons en liste, Kanban ou Gantt. Les échéances sont regroupées dans un calendrier avec rappels locaux.
- **Documents** — Notes Markdown, pièces jointes, tags et aperçus hors ligne.
- **Notes et sessions** — Suivi des résultats pondérés, dates d’évaluation facultatives, simulation de notes et bilan par session avec export CSV.
- **Recherche rapide** — Accès aux projets, tâches, documents et cours via la palette de commandes (`⌘ K`).

## Développement sur macOS

Le paquet local cible les Mac Apple Silicon sous macOS 14.5 ou version ultérieure. Pour développer, installer Node.js avec npm, Rust et les outils Xcode, puis exécuter depuis la racine du projet.

```sh
npm ci
npm run tauri dev
```

Vérifier la compilation du frontend et exécuter les tests Rust.

```sh
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Les DMG Apple Silicon sont publiés dans **Releases**. [Processus de publication macOS](.github/releasing.md)

## Données et sauvegardes

Synapse stocke sa base SQLite et ses pièces jointes dans `~/Library/Application Support/com.pierre.tauri-app/`. Dans **Réglages → Sauvegardes**, il est possible d’exporter ou de restaurer une archive `.nexusbackup`.
