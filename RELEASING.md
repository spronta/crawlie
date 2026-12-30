# Releasing crawlie

Releases are fully automated by [`.github/workflows/release.yml`](.github/workflows/release.yml).
Pushing a tag like `v0.1.0` will, in two independent tracks:

**npm (the CLI + MCP):**
1. Build `crawlie` + `crawlie-mcp` for macOS (arm64/x64), Linux (x64), Windows (x64) and publish a platform package each (`@spronta/crawlie-darwin-arm64`, …) containing the native binaries.
2. Publish the main **`crawlie`** wrapper, which pulls in the one matching platform package via `optionalDependencies` (no install-time download, no Gatekeeper prompt).

**GitHub Release (the desktop app — the only thing to download):**
3. Build the **signed + notarized universal macOS `.dmg`** and attach it to the release, then publish the release. This part lives in [`mac-app.yml`](.github/workflows/mac-app.yml).

### Releasing the Mac app on its own

This makes a draft you can download and test before anyone else sees it, and leaves npm alone:

```bash
gh workflow run mac-app.yml -f step=build     # signed, notarized, on a draft release
gh workflow run mac-app.yml -f step=publish   # make that draft public
```

The version comes from `tauri.conf.json` and the release text from `CHANGELOG.md`. To publish the matching npm packages later, run `gh workflow run release.yml --ref v1.1.0` with that version's tag.

The download is always called `Crawlie.dmg`, so `https://github.com/spronta/crawlie/releases/latest/download/Crawlie.dmg` never changes.

> The two tracks are independent: **npm publishes even if the signed desktop build fails** (e.g. an Apple secret is missing). The CLI never blocks on signing.

## npm trusted publishing

Each npm package trusts the GitHub Actions workflow in this repository.
In **Settings → Trusted Publisher** on npm, select **GitHub Actions** for
`crawlie` and each of the four platform packages
(`@spronta/crawlie-darwin-arm64`, `@spronta/crawlie-darwin-x64`,
`@spronta/crawlie-linux-x64` and `@spronta/crawlie-win32-x64`).

Use owner `spronta`, repository `crawlie` and filename `release.yml`.
Leave the environment blank and allow `npm publish`. Separate dist-tag
management is unnecessary. Only the two npm jobs request `id-token: write`.
They use the npm CLI bundled with Node 24 on GitHub-hosted runners.
No npm token is needed in Actions.

Before renaming the workflow or adding a platform, update the
[trusted publisher settings](https://docs.npmjs.com/trusted-publishers/)
for the affected packages. After a release, verify all five versions
and their provenance on npm.

## Repository secrets

Add the Apple credentials under **Settings → Secrets and variables → Actions**.

### Apple code signing & notarization
Using the Spronta Apple Developer account:

| Secret | Value |
|---|---|
| `APPLE_CERTIFICATE` | Base64 of your **Developer ID Application** certificate `.p12`: `base64 -i cert.p12 \| pbcopy` |
| `APPLE_CERTIFICATE_PASSWORD` | The password you set when exporting the `.p12`. |
| `APPLE_SIGNING_IDENTITY` | e.g. `Developer ID Application: Spronta Ltd (TEAMID)` (exact string from Keychain). |
| `APPLE_ID` | The Apple ID email used for notarization. |
| `APPLE_PASSWORD` | An **app-specific password** for that Apple ID (appleid.apple.com → Sign-In and Security). |
| `APPLE_TEAM_ID` | Your 10-character Apple Developer Team ID. |

> The `GITHUB_TOKEN` used to upload assets is provided automatically by Actions — no setup needed.

### Exporting the signing certificate

1. In **Keychain Access**, find your *Developer ID Application: Spronta…* certificate.
2. Right-click → **Export** → `.p12`, set a password (→ `APPLE_CERTIFICATE_PASSWORD`).
3. `base64 -i Certificates.p12 | pbcopy` → paste into `APPLE_CERTIFICATE`.

## Cutting a release

1. Bump versions so they all match the tag:
   - root `Cargo.toml` → `[workspace.package].version`
   - `apps/desktop/src-tauri/tauri.conf.json` → `version`
   - `apps/desktop/package.json` → `version`
   - (the npm package version is set automatically from the tag)
2. Commit, then tag and push:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
3. Watch the **Release** workflow. When it finishes you'll have:
   - `npm i -g crawlie` live on npm (5 packages: the wrapper + 4 platform packages)
   - a signed `.dmg` on the GitHub Release

> The main wrapper pins its `optionalDependencies` to the exact release version, so all five npm packages always match the tag.

## Notes

- The **CLI/MCP are npm-only** — no loose binaries on the Releases page (that's what avoids the macOS Gatekeeper prompt). The only release download is the desktop `.dmg`.
- Linux/Windows **desktop installers** aren't built yet (the CLI ships everywhere via npm; the desktop app currently targets macOS). Add matrix entries to the `desktop` job to extend.
