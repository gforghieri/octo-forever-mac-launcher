# Octo Community Launcher for Mac

Octo's launcher for the **Forever** client, running natively on Apple silicon Macs.
The game runs through [Mach9](https://github.com/athei/mach9) (Wine). No Windows or virtual machine needed.

<p><img src="docs/forever.png" alt="Forever tab in launcher 1.6.1" width="49%"> <img src="docs/mach9-install.png" alt="Installing a Mach9 version in the launcher" width="49%"></p>

A community project, not supported by Octo: report Mac problems in [Issues](../../issues).

**Needs:** an M1 or newer Mac, about 70 GB free, an Octo account.

## Install

1. Download the zip from [Releases](../../releases/latest), unzip it and move **Octo Launcher** to **Applications**.
2. The app isn't signed by Apple, so macOS blocks it the first time. Run this once in Terminal:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Octo Launcher.app"
   ```
   Or open the app, then go to **System Settings → Privacy & Security** and click **Open Anyway**.
3. Open the launcher. It asks which Mach9 to install: pick **0.4.0** (200 MB, from Mach9's official release).

## Play

1. On the **Forever** tab, choose an install folder and click **Install** (about 65 GB download). If it stalls, reopen the launcher; it resumes.
2. Click **Play Forever** and log in with your Octo account.

Addons go in `_forever_/Interface/AddOns`.

## Mach9 version and graphics

| Mach9 | DirectX 11 | DirectX 12 |
|---|---|---|
| 0.4.0 (recommended) | Works | No |
| [0.9.0](https://github.com/athei/mach9/releases/tag/v0.9.0), [0.9.1](https://github.com/athei/mach9/releases/tag/v0.9.1), [0.9.2](https://github.com/athei/mach9/releases/tag/v0.9.2) (macOS 27) | Works | Experimental |

Pick both under **Play with** on the **Forever** tab. Octo starts a new client with DirectX 11 the first two times, so DirectX 12 begins with the third start. It starts with low graphics settings: raise them in the game. **Install Mach9 versions** there downloads other versions, including new ones as Mach9 releases them (not 0.5.0 to 0.8.1: they [crash the game](https://github.com/athei/mach9/issues/357)). Each is checked (checksum and signature) and installed next to the others in `~/Applications`. If Mach9 offers to update itself, click **Skip This Version**.

## Problems

- Game won't start: **Help → Save Diagnostics to Desktop** and attach the file to an issue (your username is removed).
- *The download stopped with downloader error 1*, also after Retry: update the launcher. It now repairs this itself and keeps what you downloaded.
- *socket hang up*: Octo's server dropped the connection. Click **Retry**.
- Never share the game's `Errors` folder: those files can contain your password.

## Build it yourself

```bash
brew install aria2 squashfs
git clone https://github.com/gforghieri/octo-forever-mac-launcher.git
cd octo-forever-mac-launcher && ./tools/build.sh
```

`build.sh` downloads Octo's official Linux launcher, patches it for macOS (News and Forever tabs only)
and installs it to `~/Applications`. `--dist dist` builds the release zip instead.

| Folder | What is in it |
|---|---|
| `mac/` | The Mac code: choosing Mach9 (`mach9.js`), installing it (`mach9-install.js`), menu bar and diagnostics (`mac-support.js`), the Forever tab (`forever-tab.js`), starting the game (`octo-svptr.sh`), repairing downloads (`download.js`), starting aria2c (`aria2.js`) |
| `tools/` | Build scripts, and the patches to Octo's launcher |
| `tests/` | Tests for `mac/`: run `tools/test.sh`. GitHub runs them on every pull request |

To release, push a tag with the launcher version, like `v1.6.1-mac2`.

## Licenses

This project: [MIT](LICENSE). Octo Launcher: MIT, © Octo contributors. Electron: MIT.
Bundled aria2: GPL-2.0-or-later; its license and source links are in the app under `Contents/Resources/licenses/`.
