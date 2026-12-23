# Releasing CloneX (free, no certificate)

1. Change `version` in `desktop-win/package.json` (for example `0.2.0`).
2. Commit, then tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
3. GitHub Actions ("Release" workflow, `.github/workflows/release.yml`) builds the Windows installer + zip and the Linux AppImage + .deb, writes `SHA256SUMS.txt`, and creates a **draft** GitHub Release with all files. Read the draft, then press Publish.
   You can also run the workflow by hand from the Actions tab.

Build on your own computer (Ubuntu): `./build.sh` (Windows) and `./build-linux.sh` (Linux), then `node tools/checksums.mjs`. Files appear in `dist/`.

## Rules we keep
* Never call the Windows installer "signed" in the README, release notes or website while it is not.
* Never ask users to turn off Windows Defender or SmartScreen.

## Signing later (when you have a certificate)
Everything is prepared; nothing needs to change in the code.
* The build already edits the exe icon and version info (`win.signExecutable` is `false`, `signAndEditExecutable` is on). With a certificate, signing is switched on by `./build.sh sign`.
* Locally: `export CSC_LINK=/path/to/cert.pfx CSC_KEY_PASSWORD=...` (keep the password out of files and chat), then `./build.sh sign`.
* On GitHub: add secrets `WIN_CSC_LINK` (base64 of the .pfx) and `WIN_CSC_KEY_PASSWORD`, uncomment the "SIGNED" step in `release.yml`, and remove the plain Windows build step above it.
* Free routes worth checking later: SignPath Foundation (free certificates for open-source projects that apply and are accepted). Then update INSTALL.md and these notes to say "signed" only after a signed file really exists.
