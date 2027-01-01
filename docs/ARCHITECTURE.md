# Architecture overview

Thousand Legions is a browser-only React and TypeScript application built with Vite. It has no project-operated backend; campaign state and backups are handled in the browser.

## Source map

- `src/main.tsx` initializes the UI, asset manifest, and sound engine.
- `src/m1/` contains the current campaign interface and its feature modules. The directory name is retained from the source lineage; it does not mean the public game is an older release.
- `src/engine/` contains shared game rules and simulation logic.
- `src/data/` contains game configuration and data tables.
- `src/storage/` contains save serialization and persistence helpers.
- `src/ui/` contains shared assets, audio, and theme integration.
- `public/assets/` contains distributable game media and its manifest.
- `tests/` contains the active regression suite.

## Runtime flow

The React application composes campaign panels over shared state and game rules. Actions such as recruiting, preparing, dispatching, and resolving a battle update campaign state through typed game modules. The UI can watch battles and inspect reports; persistence is performed by browser storage and explicit import/export flows.

## Development boundaries

Keep gameplay rules separate from rendering where practical. Balance changes should be represented in focused data or rule changes and backed by deterministic tests. Changes to save serialization require tests for both valid and rejected input. Asset references should resolve through the existing registry or current module-local art imports, not hard-coded machine paths.
