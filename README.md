# Files Bridge for Herdr

**Herdr's Files panel with file transfer, on Windows and macOS.** Right-click a file or folder on a remote machine to copy it and paste it straight into File Explorer or Finder, or download it. Copy files on your computer and paste them into a folder on the server. Rename, delete or copy a path. It works the same on this computer and on remote machines your spaces run on over ssh. Files and folders show VS Code's colored icons.

![Files Bridge menu](https://raw.githubusercontent.com/Flabib/herdr-files-bridge/a0c93d9/preview.png)

A mod for the [Herdr](https://herdr.dev) desktop app. It replaces the shipped Files panel.

## The menu

| On a file or folder | On empty space |
| --- | --- |
| **Copy**: the file itself, ready for Ctrl+V in File Explorer (⌘V in Finder) or Paste here | **Paste here** |
| **Copy path** | **Copy path** (of the shown folder) |
| **Paste here** (Ctrl+V / ⌘V) | **New file…** |
| **Download** (remote) or **Show in Explorer / Finder** (this computer) | **New folder…** |
| **Rename…** | |
| **Delete** (this computer: to the Recycle Bin or Trash) or **Delete…** (remote: asks first, then deletes for good) | |

- **Copy from a server:** the file is fetched in the background first (a line at the bottom of the panel says "Copying…"), then put on the clipboard. Fetched copies are kept for a day, so you can paste later.
- **Download** goes to your Downloads folder, wherever it is (on Windows, OneDrive or another drive included).
- **Paste / upload:** copy files or folders in File Explorer (Ctrl+C) or Finder (⌘C), then **Paste here**. Or click a row and press Ctrl+V / ⌘V: it pastes into the selected folder, beside the selected file, or into the shown folder. Dragging files onto the panel does the same.
- **Keyboard:** click the panel or Tab to it, then ↑/↓ move between rows, Home/End jump to the first or last, → opens a folder (again: steps into it), ← closes it (again: up to its folder), Enter opens the row, Shift+F10 or the Menu key opens the right-click menu under it, Esc clears the selection or leaves a preview. The row the keys are on has a thin outline.
- **Never overwrites:** a taken name becomes `name (1).ext`. Unfinished transfers sit in a hidden temporary folder, so a half-copied file never shows under its real name.
- **Previews:** Markdown drawn formatted (with a Source toggle) and images fitted to the panel, from remote machines too.
- English or Russian, following the system language.

## Install

Ask the agent running in Herdr:

```
Add the Herdr mod from https://github.com/Flabib/herdr-files-bridge
```

Or, with Herdr running:

**Windows** (PowerShell):

```powershell
git clone https://github.com/Flabib/herdr-files-bridge
powershell -ExecutionPolicy Bypass -File herdr-files-bridge\install.ps1
```

**macOS**:

```sh
git clone https://github.com/Flabib/herdr-files-bridge
sh herdr-files-bridge/install.sh
```

No git? Download the ZIP from GitHub (Code → Download ZIP), unzip it and run the same script.

The script copies `mods/files-bridge` into Herdr's `mods` folder and points the Files panel of the layout on screen at it. Herdr's own layouts are read-only, so a shipped one (`main`) is cloned first as `main-files-bridge` and the window switches to it. Run it again to update. If you used Files Transfer or File Icons before, the script swaps that panel for this one.

By hand: copy `mods/files-bridge` to `~/.config/herdr-app/mods/` (on Windows `%USERPROFILE%\.config\herdr-app\mods\`), then in your layout's JSON (clone a shipped one first: `herdr-app do layout.clone --name main --as my-main`) change the Files block's `"mod": "files"` to `"mod": "files-bridge"`, keeping its `"id": "files"`. Check it with `herdr-app check <that folder>`.

**Uninstall:** switch layouts back (ctrl-shift-l), then delete the `mods/files-bridge` folder and the cloned layout file.

## Requirements

**Windows 10 or 11**, nothing to install beyond Herdr:

- Windows PowerShell 5.1 (built in). The mod runs it with `-ExecutionPolicy Bypass`; if your organization blocks that by Group Policy, the mod can't work.
- OpenSSH Client, for transfers (`C:\Windows\System32\OpenSSH\scp.exe`). It comes with Windows 10 1809 and later and is usually on already. See [Turning on OpenSSH Client](#turning-on-openssh-client) if it isn't.
- No WSL and no Git Bash. Git for Windows is only used, if it is there, for the change marks in the tree.

**macOS**: `scp` and the tools that come with macOS.

**Remote machines**: added to Herdr through ssh, with a key or an agent (no password prompts: transfers run with `BatchMode=yes`; see [Setting up an ssh key](#setting-up-an-ssh-key)). A Unix shell with `sh`, `mktemp`, `mv`, `ln`, `rm`, and SFTP enabled (the default in OpenSSH).

Linux desktops are not supported.

### Turning on OpenSSH Client

Check first, in PowerShell:

```powershell
Test-Path "$env:SystemRoot\System32\OpenSSH\scp.exe"
```

`True` means it's there and there's nothing to do. If it says `False`, turn it on in one of these ways:

- **Settings:** on Windows 11, Settings → System → Optional features → View features (next to "Add an optional feature"), search for **OpenSSH Client**, tick it, then Next → Add. On Windows 10: Settings → Apps → Optional features → Add a feature → **OpenSSH Client** → Install.
- **PowerShell as administrator** (right-click Start → Terminal (Admin)):

  ```powershell
  Add-WindowsCapability -Online -Name OpenSSH.Client~~~~0.0.1.0
  ```

Then restart Herdr so it picks up `scp`.

### Setting up an ssh key

Transfers can't type a password, so the server has to let you in with a key. Skip this if `ssh -o BatchMode=yes user@server echo ok` already prints `ok`.

1. **Make a key** (once per computer). Press Enter at each question; a passphrase is optional (see step 4):

   ```powershell
   ssh-keygen -t ed25519
   ```

   It writes `id_ed25519` (private, never share it) and `id_ed25519.pub` (public) in `%USERPROFILE%\.ssh` on Windows, `~/.ssh` on macOS.

2. **Put the public key on the server.** This asks for the server's password one last time.

   Windows (PowerShell):

   ```powershell
   $key = (Get-Content -Raw "$env:USERPROFILE\.ssh\id_ed25519.pub").Trim()
   ssh user@server "mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '$key' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
   ```

   macOS:

   ```sh
   ssh-copy-id user@server
   ```

3. **Check it:** `ssh -o BatchMode=yes user@server echo ok` should print `ok` without asking anything.

4. **Only if you set a passphrase:** load the key into the ssh agent so nothing prompts.
   - Windows, PowerShell as administrator, once: `Set-Service ssh-agent -StartupType Automatic; Start-Service ssh-agent`. Then, as yourself: `ssh-add`.
   - macOS: `ssh-add --apple-use-keychain ~/.ssh/id_ed25519`.

5. **Optional, a short name:** add the server to `%USERPROFILE%\.ssh\config` (Windows) or `~/.ssh/config` (macOS) so `ssh myserver` works:

   ```
   Host myserver
     HostName 203.0.113.10
     User ubuntu
   ```

Then add the server as a machine in Herdr, by that name or by `user@server`.

## What it runs

**Windows:** `powershell.exe` for listing folders, the clipboard, the Recycle Bin, image previews, the language (`Get-UICulture`) and the Downloads folder; `scp.exe` for transfers; `explorer.exe` for Show in Explorer and Open; `git` if present.
**macOS:** `sh`, `scp`, `cp`, `trash`, `sips`, `open`, `pbcopy`, `osascript` (clipboard), `defaults read -g AppleLanguages`, `git`.
**On a remote machine:** `mktemp`, `mv`, `ln`, `mkdir`, `rm -rf` when you delete, and `sh`/`git` to list folders like Herdr's own Files panel.

It uses `hc machine ls` to find a machine's ssh address. No network requests of its own beyond scp to your machines; no data leaves them.

## Status

Built and tested on Windows 11 with Herdr's desktop app and remote machines over ssh. The macOS code comes from Files Transfer; the parts added here (Copy as a file, the new menu order and labels) were written for macOS too but have not been tested on a Mac yet. Reports are welcome.

## Updating the icons

```sh
node tools/build-icons.mjs            # the pinned version, 5.40.0
node tools/build-icons.mjs 5.41.0     # another one
```

## Credits and license

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Files Bridge is a modified version of [Files Transfer](https://github.com/vladimiryakimenko/herdr-files-transfer) by vladimiryakimenko, which builds on [File Icons](https://github.com/amster93/herdr-file-icons) by amster93 and Herdr's shipped `files` mod. Icons: [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme), MIT, see [mods/files-bridge/LICENSE-material-icon-theme.txt](mods/files-bridge/LICENSE-material-icon-theme.txt). Menu glyphs and chevrons: [Lucide](https://lucide.dev), ISC, see [LICENSE-Lucide.txt](LICENSE-Lucide.txt).
