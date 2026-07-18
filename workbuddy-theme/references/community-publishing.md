# Publish a theme to the community registry

Use this workflow only when the user asks to contribute or synchronize a theme with the repository. Creating a local theme does not imply permission to commit, push, or open a pull request.

## Required repository shape

Place the canonical theme at `workbuddy-theme/assets/<theme-id>/`. The directory name must exactly match `theme.json.id`. Include `theme.json`, the scoped CSS file, `preview.png`, and every local asset referenced by the manifest. Do not include real-app captures, logs, credentials, user data, generated runtime state, or machine-specific paths.

## Agent checklist

1. Read `references/workbuddy-contract.md` and validate the design against its safety and QA requirements.
2. Confirm every distributable artwork and font may be redistributed. If rights are unclear, stop short of publishing and explain the issue.
3. Increment the semantic version for every visible change.
4. Run:

   ```bash
   node workbuddy-theme/scripts/validate-theme.mjs workbuddy-theme/assets/<theme-id>
   node workbuddy-theme/scripts/workbuddy-theme.mjs dry-run workbuddy-theme/assets/<theme-id>
   node workbuddy-theme/scripts/build-registry.mjs
   node workbuddy-theme/scripts/build-registry.mjs --check
   ```

5. Inspect `git diff --check`, `git status --short`, and the staged diff. Check filenames and binary assets for secrets or personal content.
6. Update user-facing documentation if the theme needs special setup or attribution.
7. Prepare a focused branch and Pull Request. State whether the result was only statically validated or also visually verified in a real WorkBuddy session.

## Registry contract

`build-registry.mjs` is the only supported way to update `workbuddy-theme/registry.json`. It records theme metadata plus the size and SHA-256 of every distributable file. Theme Manager accepts only the repository's HTTPS raw-content origin, verifies each downloaded file, stages the complete theme, validates it, and then swaps it into the user library atomically.

Never hand-edit hashes or add a second download origin. A contributor changes theme source files; the generator changes the registry.

## Pull Request description

Include:

- theme name, ID, version, and light/dark mode
- source visual and redistribution status
- WorkBuddy versions tested
- wide and narrow viewport checks
- static validation, live application, restoration, and remaining QA status
- one safe preview without personal data
