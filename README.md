# Octo Launcher for Mac (unofficial)

Octo's launcher for the **Forever** client, running natively on Apple silicon Macs.
The game runs through [Mach9](https://github.com/athei/mach9) (Wine). No Windows or virtual machine needed.

<p><img src="docs/forever.png" alt="Forever tab" width="49%"> <img src="docs/news.png" alt="News tab" width="49%"></p>

Community project, not supported by Octo: report Mac problems in [Issues](../../issues).

**Needs:** an M1 or newer Mac, about 70 GB free, an Octo account.

## Install

1. Download the zip from [Releases](../../releases/latest), unzip it and move **Octo Launcher** to **Applications**.
2. The app isn't signed by Apple, so macOS blocks it the first time. Run this once in Terminal:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Octo Launcher.app"
   ```
   Or open the app, then go to **System Settings → Privacy & Security** and click **Open Anyway**.
3. Open the launcher and accept the **Mach9 0.4.0** download (200 MB, from Mach9's official release).

## Play

1. On the **Forever** tab, choose an install folder and click **Install** (63.5 GB download). If it stalls, reopen the launcher; it resumes.
2. Click **Play Forever** and log in with your Octo account.

Addons go in `_forever_/Interface/AddOns`.

## Mach9 version

Use **Mach9 0.4.0**: newer versions crash the game after about 5 seconds ([athei/mach9#357](https://github.com/athei/mach9/issues/357)).
The **Mach9** menu in the menu bar switches versions. If Mach9 offers to update itself, click **Skip This Version**.

## Problems

- Game won't start: **Help → Save Diagnostics to Desktop** and attach the file to an issue (your username is removed).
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

## Licenses

This project: [MIT](LICENSE). Octo Launcher: MIT, © Octo contributors. Electron: MIT.
Bundled aria2: GPL-2.0-or-later; its license and source links are in the app under `Contents/Resources/licenses/`.
