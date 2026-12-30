# Octo Community Launcher for Mac

Octo's launcher for the **Forever** client, running natively on Apple silicon Macs. The game runs through [Mach9](https://github.com/athei/mach9) (Wine).

<p><img src="docs/forever.png" alt="The Forever tab" width="70%"></p>

A community project, not supported by Octo: report Mac problems in [Issues](../../issues).

**Needs:** an M1 or newer Mac, about 75 GB free, an Octo account.

## Install and play

1. Download the zip from [Releases](../../releases/latest), unzip it and move **Octo Launcher** to **Applications**.
2. The app isn't signed by Apple, so macOS blocks it the first time. Run this once in Terminal:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Octo Launcher.app"
   ```
   Or open the app, then go to **System Settings → Privacy & Security** and click **Open Anyway**.
3. Open the launcher and click **Install Mach9** on the **Forever** tab.
4. Choose an install folder and click **Install** (about 69 GB). If it stalls, reopen the launcher; it resumes.
5. Click **Play Forever** and log in with your Octo account.

Addons go in `_forever_/Interface/AddOns`. The version of the launcher is at the bottom right, like `v1.6.1-mac6`.

## Mach9 and DirectX

Choose both under **Play with**, and switch at any time. Choosing a Mach9 version you don't have installs it next to the others.

| Your Mac | Recommended | Also possible |
|---|---|---|
| macOS 27 or newer | Mach9 0.9.2, DirectX 12 | Any version, DirectX 11 |
| macOS 26.4 or newer | Mach9 0.4.0, DirectX 11 | |

- Octo starts a new client with DirectX 11 the first two times, so DirectX 12 begins with the third start.
- Mach9 0.5.0 to 0.8.1 are left out: they [crash the game](https://github.com/athei/mach9/issues/357).
- If Mach9 offers to update itself, click **Skip This Version**.

## Problems

- **The game won't start:** attach the file from **Help → Save Diagnostics to Desktop** to an issue (your username is removed).
- **The download stops with an error:** click **Retry**. It keeps what you downloaded.
- **Never share the game's `Errors` folder:** those files can contain your password.

## Development

```bash
brew install aria2 squashfs
./tools/build.sh
```

This downloads Octo's newest official Linux launcher, adapts it for macOS and installs it to `~/Applications`. Run `tools/test.sh` after it.

The Mac code is in `mac/`, and the few changes to Octo's code are in `tools/patch.py`. Each file starts with what it does.

**New launcher from Octo:** a daily GitHub run builds and tests it, then opens an issue that says whether it works. To release, push a tag with Octo's version and the Mac release: `v1.6.2-mac1`.

**New Mach9:** the launcher offers it by itself as "not tested yet". After testing, add it to `TESTED` in `mac/mach9.js`.

## Licenses

This project: [MIT](LICENSE). Octo Launcher: MIT, © Octo contributors. Electron: MIT.
Bundled aria2: GPL-2.0-or-later; its license and source links are in the app under `Contents/Resources/licenses/`.
