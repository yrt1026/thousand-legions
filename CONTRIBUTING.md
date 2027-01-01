# Contributing

Thanks for helping improve Thousand Legions. Small, reproducible changes are easiest to review and merge.

## Before opening an issue

- Search existing issues for the same problem.
- Include the game version or commit, browser/OS when relevant, and exact steps to reproduce.
- Separate a confirmed defect from a balance preference or new feature idea.
- Never attach credentials, browser profiles, or an unredacted personal save file.

## Balance and gameplay proposals

For a numeric change, explain:

1. What player-facing problem the change addresses.
2. The current and proposed behavior, with a concrete example.
3. How you observed it (seed, test, battle report, or reproducible steps).
4. What undesirable side effect you checked for.

For random outcomes, compare repeated runs or deterministic tests rather than relying on one anecdotal playthrough.

## Code changes

1. Work from `main` and keep a change focused.
2. Use the existing TypeScript/React conventions and avoid unrelated refactors.
3. Add or update a regression test for behavior changes.
4. Run `npm ci --ignore-scripts`, `npm test`, and `npm run build`.
5. Open a pull request with the problem, solution, verification output, and any known limitations.

The game is client-side and does not need API credentials or a server to develop. Do not add external network calls or services without explaining their necessity, privacy impact, and maintenance cost.

## AI-assisted contributions

AI tools may be used, but the contributor is responsible for checking correctness, source attribution, and compatibility with this repository's licenses. Describe material AI-assisted changes in the pull request when that context helps reviewers evaluate them. Do not submit generated code or assets that reproduce third-party material without permission.
