# Files Bridge

Herdr's Files panel with file transfer, on macOS and Windows, with VS Code's file icons. Right-click a file or folder for a short menu: Copy (the file itself, ready to paste in Finder or File Explorer), Copy path, Paste here (upload what you copied), Download (from a remote machine) or Show in Finder/Explorer (here), Rename…, and Delete… It works the same on this computer and on remote machines the space runs on over ssh. Markdown opens formatted and images open fitted to the panel. Files dragged onto the panel upload too. It replaces the shipped Files panel in the person's layout.

![Files Bridge](preview.png)

## What you see

- **The panel**, wherever the layout's Files block is (in Herdr's `main`: the right-hand panel opened with the tab bar's Files button). `background` fill, 1px `border`, 10px radius.
- **Header**, 42px, 1px `border` under it: "Files" semibold; on the right, 12px `muted`, the shown folder's name. With a file open: a `←` on the left and, on the right, the file's 14px icon and its path.
- **Tree**, 6px padding; rows 28px, 7px radius, the selected row (last clicked, right-clicked or reached with the keys) on `selected` with a 1px `ring` outline while the panel has the keyboard (every row has a clear 1px border, so nothing shifts), `hover` on hover; with the keyboard here and no row selected, the panel's own border is `ring`; 13px text indented 8px + 18px per depth; a 12px chevron (`dim`) for folders, an empty 12px slot for files; the item's **16px full-colour icon** (Material Icon Theme, drawn with `image()`); the name, truncated; the git mark on the right, 11px (`A` in `ansi2`, `M` in `blocked`, `D`/`U` in `ansi1`). Folders first, then files, each alphabetical; `.git` and the mod's own `.herdr-upload.*` / `.herdr-download.*` folders are never listed.
- **Transfer line**, only while something transfers: 30px at the bottom, 1px `border` on top, 12px `muted`: a 12px spinner (`working`, one turn per 900 ms) and "Downloading a.txt…", "Uploading folder…", "Copying a.txt…" or "Transferring 3…".
- **Menu** (popup at the pointer, 250px wide, `popover`, 5px padding, 12.8px text): 31px rows, 7px radius; a 14px glyph in `muted` (or an empty 14px slot, so labels line up) and the label in `foreground`. The row picked with ↑/↓ is on `selected`, the row under the pointer on `hover`, so the two never look alike. After a right-click no row is picked until ↑/↓ (↓ starts at the first, ↑ at the last; Enter does nothing before that); opened with Shift+F10 or the Menu key, the first row starts picked. Dividers: 1px `border`, 4px vertical and 7px side margin. Delete is the only red row (`ansi1` glyph and text; the text turns `ansi9` on a highlighted row).
  - file or folder: **Copy**, Copy path, Paste here (with the shortcut `⌘V` or `Ctrl+V` on the right, 11px, `muted` and `foreground` on a highlighted row), **Download** (remote) or **Show in Finder / Show in Explorer** (here), divider, Rename…, divider, Delete (here) or Delete… (remote, it confirms first)
  - empty space in the tree: Paste here, Copy path, divider, New file…, New folder…
- **Delete confirmation** (remote only; dialog 420×176, `popover`, 18px padding, 10px gap): "Delete file “a.txt”?" (14px semibold), `machine:path` (12px `muted`), "This can't be undone." or, for a folder, "The folder and everything in it will be deleted. This can't be undone." (12px `muted`); Cancel (`input` border) and Delete (`ansi1` fill, `background` text) at the bottom right, 32px high, 8px radius.
- **Name dialog** for New file…, New folder… and Rename… (440×214): title, "In <folder>" and the "Name" label (12px and 11.5px `muted`), a 36px Name input with an `accent` border (`ansi1` with the error under it), Cancel and Create/Rename.
- Text is Russian when the system language is Russian (macOS: first preferred language; Windows: the UI culture), else English.

## How it behaves

| Action | Result |
| --- | --- |
| Click a folder / file | Opens or closes it / shows it read-only in the panel, like the shipped Files panel |
| Right-click a row or the tree's empty space | The menu for that item / for the shown folder; ↑/↓ move, Enter picks, Esc or a click outside closes |
| Copy | Puts the item itself on the clipboard, as ⌘C in Finder or Ctrl+C in File Explorer would. A remote item is fetched first into `<app home>/data/files-bridge/clip/<id>/` (the transfer line says "Copying a.txt…"), then put on the clipboard. Toast "Copied a.txt" |
| Copy path | The absolute path on the item's machine; Windows paths with backslashes |
| Paste here | Uploads what Finder or File Explorer put on the clipboard into the folder (a file's: its parent; empty space: the shown folder). "Nothing to paste" toast when the clipboard holds no files |
| Keys in the tree (after a click on the panel, or Tab) | ↑/↓ move the selection (none yet: the first / last row), Home/End the first / last row, scrolled into view. → on a closed folder opens it, on an open one steps to its first child. ← on an open folder closes it, else steps to the row's folder. Enter: as a click. Shift+F10 or the Menu key: the right-click menu under the row (the shown folder's with nothing selected). Esc in a preview: back to the tree, the selected row in view |
| Click a row, then ⌘V (macOS) or Ctrl+V (Windows) | Paste into the selected folder, beside the selected file; with nothing selected (Esc or a press on empty tree space clears it) into the shown folder |
| Drop files onto the panel | On a folder: into it; on a file: beside it; on empty space: into the shown folder |
| Download (remote) | `scp -r -p` from the machine's ssh address into the Downloads folder (Windows: wherever Downloads was moved, OneDrive included) under a free name (`a (1).txt`, `folder (1)`). Toast "Downloaded a.txt" with the path, or the scp error |
| Show in Finder / Explorer (here) | Opens the folder with the item selected |
| Upload finishes | Items move into place under free names, never overwriting; toast "Uploaded a.txt" or "Uploaded 3 items"; the tree refreshes |
| Rename…, New file…, New folder… | The name dialog; Enter submits, Esc cancels. `/`, control characters, `.` and `..` are refused in the dialog, and in a folder on this Windows computer also `\ : * ? " < > |`; a taken name gives the toast "“x” already exists" and nothing is replaced. A new entry's folders open and it is selected |
| Delete (here) | Moves the item to the Trash (macOS) or the Recycle Bin (Windows) at once, no confirmation; both can be undone there |
| Delete… (remote) | The confirmation, then `rm -rf` on the machine; toast "Deleted a.txt"; an open preview of it closes |
| Click Markdown / an image | Formatted Markdown with a Source/Preview chip / the image fitted, with its size and an Open button. Remote images are copied here first. macOS converts HEIC, TIFF, AVIF and ICO with `sips`; Windows converts TIFF and ICO with System.Drawing and shows an error for HEIC and AVIF |

The panel follows the focused pane's folder (on its machine), refreshes every 10 s and on local folder changes, like the shipped Files panel. No agent statuses are shown.

## Built from

- **One mod**, `mods/files-bridge/`, `mod.json` `{ "place": "none" }`. `main.js` is Herdr's shipped `files` mod with File Icons' and Files Transfer's changes, plus the Windows paths and Copy. `windows.ps1` runs the Windows transfers. `icons/` (1184 SVGs) and `icons.js` come from Material Icon Theme 5.40.0 via `tools/build-icons.mjs`. Glyphs: `copy.svg`, `link.svg` (Copy path), `paste.svg`, `download.svg`, `trash.svg`, `file-plus.svg`, `folder-plus.svg`, `chevron-*.svg` (Lucide); `finder.svg`, `folder.svg`, `square-pen.svg`, `spinner.svg` (Herdr's workspace-chrome).
- **The same mod draws four things**: the panel; the menu when `props().menu` is set (`openOverlay({ mod: "files-bridge", kind: "popup", width: 250, height: menuHeight(items), props: { menu } })`, height = 10 + 31 per row + 9 per divider); the delete confirmation (`props().confirm`, `kind: "dialog"`); the name dialog (`props().ask`). Overlays hand the choice back through shared `files-bridge.request` (`{ id, action, path, name, dir, on, from }`), and only the panel copy whose random `from` id opened the menu acts on it, because an overlay's tasks end when it closes and a transfer outlives it.
- **Layout**: the Files block keeps `"id": "files"` (the tab bar's button selects it by id) and gets `"content": { "mod": "files-bridge" }`. `install.sh` (macOS) and `install.ps1` (Windows) clone a shipped layout first.
- `herdr`: `spaces`, `panes`, `focused`, `exec` (with `on` for the space's machine), `hc(["machine","ls","--json"])` (a machine's ssh `target`), `readTextFile`, `writeTextFile`, `watchFolder`, `theme`, `settings`, `window` (`platform`), `props`, `openOverlay`, `closeOverlay`, `shared`/`setShared` (`files-bridge.request`, `files-bridge.lang`), `notify`, `appHome`, `home`.
- **Programs, macOS**: `sh`, `scp`, `cp`, `mktemp`, `mv`, `ln`, `rm`, `find`, `git`, `trash`, `sips`, `open`, `pbcopy`, `osascript -l JavaScript` (NSPasteboard file URLs, read and write), `defaults read -g AppleLanguages`.
- **Programs, Windows**: only what Windows ships. `powershell.exe` 5.1 with `-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand` (UTF-16LE base64, so no quoting breaks): `Get-ChildItem` for the listing, `Set-Clipboard -LiteralPath` / `Get-Clipboard -Format FileDropList` for files, `Set-Clipboard -Value` for paths, Microsoft.VisualBasic `SendToRecycleBin`, System.Drawing for image sizes and conversion, `Get-UICulture`, `Shell.Application` `shell:Downloads` for the Downloads folder. `%SystemRoot%\System32\OpenSSH\scp.exe` for transfers, `explorer.exe /select,` to show an item. `git` is used for the change marks when it is on PATH.
- **Remote machines** need a Unix shell: `sh`, `mktemp`, `mv`, `ln`, `mkdir`, `rm`, and an SFTP-capable sshd.
- **Transfers run detached** because `exec` stops at 30 s: on macOS `nohup sh -c … &`, on Windows `Start-Process -WindowStyle Hidden powershell -File windows.ps1 <op> <job>`. Each writes `<app home>/data/files-bridge/<id>.log`, `.dest`, then `<id>` with the exit code; the panel polls once a second while any runs. Download: into a `.herdr-download.*` folder inside the target folder, then claim a free name. Upload: `mktemp -d <dir>/.herdr-upload.XXXXXX` on the target, copy into it, then move each item into place under a free name and print the names used.

## Watch out

- **Free names must be claimed atomically.** Checking for the name and then moving lets two transfers that finish together overwrite each other. macOS/remote: `ln tmp/x dest` for files and `mkdir dest` for folders, both fail if `dest` exists, then move a folder's contents in (globs `* .[!.]* ..?*` so dotfiles come too). Windows: `[IO.File]::Move` / `[IO.Directory]::Move`, which fail when the target exists.
- **`herdr-app.exe` is a GUI program**: PowerShell doesn't wait for it or set `$LASTEXITCODE`. Scripts run it through `Start-Process -Wait -PassThru` with redirected output.
- **Never pass `/tmp/...` through Git Bash** to a Windows program: MSYS rewrites it. Remote commands go through `exec` with `on` and an argument array, never `ssh host "cmd"`.
- **Check the upload's temporary folder** before copying: if `mktemp` printed nothing, the copy would land in the target's root. The panel refuses any folder that isn't `<dir>/.herdr-upload.*`.
- **scp's remote path isn't shell-quoted** with OpenSSH 9+ (SFTP), so `host:/path with spaces` works as is. Don't add quotes.
- **ssh needs no prompts:** `-o BatchMode=yes -o ConnectTimeout=15`, or a transfer hangs forever.
- **A popup's `cx` tasks die with it**, so the menu never runs the action itself.
- **The Windows clipboard needs an STA process.** `Set-Clipboard -LiteralPath` works in a fresh `powershell.exe` (STA by default), which is what `exec` starts.
- Local paths are kept with forward slashes inside the mod and turned into backslashes only for Windows programs and Copy path.
- **Never draw text in `dim`.** Herdr's shipped panel does, but on the dark theme it measures 3.3:1 on `background` and 2.8:1 on `popover`, under WCAG AA's 4.5:1. Use `muted`. On a highlighted menu row even `muted` (4.0:1) and `ansi1` (4.5:1) fall short, so the hint and the red label switch to `foreground` and `ansi9` there. Chevrons can stay `dim`: glyphs need 3:1.
- `on_size_change` reports window points: divide by `settings().zoom` before fitting an image.
- The name `LANG` is already used (the preview's language map); the language key is `LANG_KEY`.
- Refuse to delete the shown folder itself or a path with fewer than two parts (`/etc`, `C:/Users`).
- Remote copies for Copy stay in `data/files-bridge/clip/` for a day, so a later paste still finds them; older ones are removed when the panel starts.
- Large deletes go through `exec` and can hit its 30 s limit. Linux desktops are not supported.
- The macOS paths for Copy and the Downloads changes were written without a Mac to test on.

## Done when

- `herdr-app check mods/files-bridge` passes, and the Files button shows the tree with coloured icons.
- With only the keyboard after one click on the panel: ↓ selects the first row, → opens a folder and steps in, Enter shows a file, Esc comes back with the row in view, Shift+F10 opens the menu under the row and Enter picks from it.
- In a remote space, Download on a file puts it in Downloads; doing it twice gives `name (1).ext`; Download on a folder brings its dotfiles too.
- Copy on a remote file, then Ctrl+V in File Explorer (or ⌘V in Finder): the file is pasted there.
- Copy a file and a folder in File Explorer or Finder, then Paste here on a remote folder: both appear; pasting again gives `name (1)` copies; no `.herdr-upload.*` folder is left.
- Rename… to a name that exists gives "“x” already exists" and changes nothing.
- Delete… on a remote file opens the confirmation with `machine:path`; Esc leaves the file; Delete removes it. Delete… on a local file sends it to the Trash or Recycle Bin.
- On Windows, all of the above works with Git for Windows removed from PATH.
