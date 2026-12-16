// Files Bridge: Herdr's Files panel with file transfer between this computer and the machines
// your spaces run on (over ssh), on macOS and Windows, with VS Code's Material Icon Theme icons.
// A lazy file browser for the focused pane's folder, with bounded read-only previews, and a
// right-click menu: copy (the file itself, for Finder or File Explorer), copy path, paste
// (upload), download, show in Finder/Explorer, rename, move to the Trash/Recycle Bin (here) or
// delete (remote).
//
// Modified by Flabib (https://github.com/Flabib/herdr-files-bridge, Apache-2.0) from Files
// Transfer by vladimiryakimenko (https://github.com/vladimiryakimenko/herdr-files-transfer,
// Apache-2.0), itself based on File Icons by amster93 (https://github.com/amster93/herdr-file-icons,
// Apache-2.0) and Herdr's shipped `files` mod (https://github.com/herdrdev/herdr-app, Apache-2.0).
// Changed here: native Windows support (PowerShell and Windows' OpenSSH, windows.ps1), Copy to
// the clipboard as a file, a reorganised menu, the real Downloads folder, the rename to files-bridge.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView, InputState, Input, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, run, exec, readTextFile, watchFolder, theme, settings, window, props, openOverlay, closeOverlay, shared, setShared, notify, hc, appHome, home } from "herdr";
import ICONS from "./icons.js";

// Windows (no WSL), fully native: everything on this computer runs through PowerShell, Windows'
// own OpenSSH scp and Explorer, never Git Bash (sh, cp, mktemp, ln, rm). Transfers and
// free-name placing are in windows.ps1. Local paths are kept with forward slashes inside the
// mod (C:/Users/...), which PowerShell, scp, git and readTextFile all accept, and turned back
// into backslashes only for Explorer and what the person copies. Commands on a remote machine
// still run there (exec with `on`), as on macOS. The macOS pieces (osascript, pbcopy, open,
// trash, sips, defaults) are replaced too.
const WINLOCAL = () => window()?.platform === "windows" && !settings()?.wsl;
const here = on => !on && WINLOCAL();
const fwd = p => typeof p === "string" ? p.replace(/\\/g, "/") : p;
const native = p => WINLOCAL() ? p.replace(/\//g, "\\") : p;
const HOME = () => WINLOCAL() ? fwd(home()) : home();
const APP = () => WINLOCAL() ? fwd(appHome()) : appHome();
const WIN_SCRIPT = () => `${APP()}/mods/files-bridge/windows.ps1`;
const psq = s => "'" + String(s).replace(/['‘’‚‛]/g, "$&$&") + "'";
// -EncodedCommand (UTF-16LE, base64) carries any file name through untouched by command-line quoting.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function utf16base64(s) {
  const b = [];
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b.push(c & 255, c >> 8); }
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
  }
  return out;
}
const ps = (script, timeout) => exec("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand",
  utf16base64("[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $ProgressPreference = 'SilentlyContinue'; " + script)],
  timeout ? { timeout } : undefined);
// What the macOS build does with rm -rf / mv / mkdir -p on this computer.
const rmHere = (...paths) => WINLOCAL()
  ? ps(paths.map(p => `Remove-Item -LiteralPath ${psq(p)} -Recurse -Force -ErrorAction SilentlyContinue`).join("; "))
  : exec("rm", ["-rf", "--", ...paths]);
const mvHere = (a, b) => WINLOCAL()
  ? ps(`$ErrorActionPreference = 'Stop'; Move-Item -LiteralPath ${psq(a)} -Destination ${psq(b)}`)
  : exec("mv", [a, b]);
const mkdirHere = p => WINLOCAL()
  ? ps(`$ErrorActionPreference = 'Stop'; [void][IO.Directory]::CreateDirectory(${psq(p)})`)
  : exec("mkdir", ["-p", p]);
// Starts windows.ps1 detached (a transfer outlives exec's 30 s), its job written next to the status file.
async function winDetached(op, job) {
  const file = `${job.status}.json`, dir = job.status.slice(0, job.status.lastIndexOf("/"));
  const quoted = p => psq(`"${native(p)}"`);
  const r = await ps(`$ErrorActionPreference = 'Stop'; [void][IO.Directory]::CreateDirectory(${psq(dir)}); `
    + `[IO.File]::WriteAllText(${psq(file)}, ${psq(JSON.stringify(job))}); `
    + `Start-Process -WindowStyle Hidden -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList `
    + `'-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',${quoted(WIN_SCRIPT())},'-Op','${op}','-Job',${quoted(file)}`);
  if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
}
// New file / new folder / rename on this computer; each refuses to replace what is there (exit 17).
const WIN_MAKE_FILE = p => `$p = ${psq(p)}; if (Test-Path -LiteralPath $p) { exit 17 }; try { [IO.File]::Open($p, 'CreateNew').Dispose() } catch { if (Test-Path -LiteralPath $p) { exit 17 }; throw }`;
const WIN_MAKE_FOLDER = p => `$p = ${psq(p)}; if (Test-Path -LiteralPath $p) { exit 17 }; [void][IO.Directory]::CreateDirectory($p)`;
// A rename that only changes case is the same entry on Windows: it goes through a temporary name.
const WIN_MOVE = (a, b) => `$a = ${psq(a)}; $b = ${psq(b)}; if ($a -ieq $b) { $t = $a + '.herdr-rename'; Move-Item -LiteralPath $a -Destination $t; Move-Item -LiteralPath $t -Destination $b; exit 0 }; if (Test-Path -LiteralPath $b) { exit 17 }; Move-Item -LiteralPath $a -Destination $b`;

// Right-click menu on a file or folder: download it to ~/Downloads (scp from a remote
// machine, cp here), paste files copied in Finder into it (upload), copy its path, show it
// in Finder, delete it after a confirmation. Files dropped from Finder upload too. The menu
// and the confirmation are this mod opened as a popup / dialog (props().menu, .confirm);
// they hand the choice to the panel that opened them through shared "files.request", since
// an overlay's tasks end when it closes and a transfer can take long.
const REQUEST = "files-bridge.request";
const LANG_KEY = "files-bridge.lang";
const MENU_ROW = 31;
// Our temporary folders, never listed in the tree.
const TEMP = /^\.herdr-(upload|download)\./;
// Runs detached so a download isn't bound by exec's 30 s. It fetches into a hidden
// temporary folder next to the target, then claims a free name atomically ("a (1).txt")
// and writes that path to <status>.dest and the exit code to <status>.
const FETCH = `src=$1 dir=$2 name=$3 st=$4 mode=$5 isdir=$6
mkdir -p "$dir" "\${st%/*}" || exit 1
rm -f "$st" "$st.dest"
tmp=$(mktemp -d "$dir/.herdr-download.XXXXXX") || exit 1
nohup sh -c '
mode=$1 src=$2 tmp=$3 dir=$4 name=$5 isdir=$6 st=$7
if [ "$mode" = scp ]; then scp -r -p -o BatchMode=yes -o ConnectTimeout=15 "$src" "$tmp/$name"; else cp -R -p "$src" "$tmp/$name"; fi >"$st.log" 2>&1
code=$?
if [ $code = 0 ]; then
  base=$name ext=
  if [ "$isdir" != 1 ]; then case "$name" in ?*.*) base=\${name%.*} ext=.\${name##*.};; esac; fi
  dest="$dir/$name" i=0
  if [ "$isdir" = 1 ]; then
    while ! mkdir "$dest" 2>/dev/null; do [ -e "$dest" ] || { code=1; break; }; i=$((i+1)); dest="$dir/$base ($i)$ext"; done
    if [ $code = 0 ]; then (cd "$tmp/$name" && for f in * .[!.]* ..?*; do if [ -e "$f" ] || [ -L "$f" ]; then mv "$f" "$dest/" || exit 1; fi; done) || code=1; fi
  else
    while ! ln "$tmp/$name" "$dest" 2>/dev/null; do [ -e "$dest" ] || { code=1; break; }; i=$((i+1)); dest="$dir/$base ($i)$ext"; done
  fi
  [ $code = 0 ] && printf %s "$dest" >"$st.dest"
fi
rm -rf "$tmp"
echo $code >"$st"' fetch "$mode" "$src" "$tmp" "$dir" "$name" "$isdir" "$st" </dev/null >/dev/null 2>&1 &`;

// Upload, detached like FETCH: copies local files into a temporary folder on the target
// (made beforehand with mktemp there) and writes the exit code to <status>.
const SEND = `st=$1 mode=$2 dest=$3; shift 3
mkdir -p "\${st%/*}" || exit 1
rm -f "$st"
nohup sh -c 'st=$1 mode=$2 dest=$3; shift 3
if [ "$mode" = scp ]; then scp -r -p -o BatchMode=yes -o ConnectTimeout=15 "$@" "$dest"; else cp -R -p "$@" "$dest"; fi >"$st.log" 2>&1
echo $? >"$st"' send "$st" "$mode" "$dest" "$@" </dev/null >/dev/null 2>&1 &`;

// Runs on the target machine once an upload is in: moves each uploaded item from the
// temporary folder into place under a free name, prints the names it used, removes the folder.
const PLACE = `tmp=$1 dir=$2
for p in "$tmp"/* "$tmp"/.[!.]* "$tmp"/..?*; do
  [ -e "$p" ] || [ -L "$p" ] || continue
  name=\${p##*/} base=\${p##*/} ext= i=0 dest="$dir/\${p##*/}"
  if [ -d "$p" ] && [ ! -L "$p" ]; then
    while ! mkdir "$dest" 2>/dev/null; do [ -e "$dest" ] || exit 1; i=$((i+1)); dest="$dir/$name ($i)"; done
    (cd "$p" && for f in * .[!.]* ..?*; do if [ -e "$f" ] || [ -L "$f" ]; then mv "$f" "$dest/" || exit 1; fi; done) || exit 1
  else
    case "$name" in ?*.*) base=\${name%.*} ext=.\${name##*.};; esac
    while ! ln "$p" "$dest" 2>/dev/null; do [ -e "$dest" ] || exit 1; i=$((i+1)); dest="$dir/$base ($i)$ext"; done
  fi
  printf '%s\\n' "\${dest##*/}"
done
rm -rf "$tmp"`;

// Files copied in Finder (⌘C): their paths, from the general pasteboard.
const CLIPBOARD = `ObjC.import("AppKit");
const urls = $.NSPasteboard.generalPasteboard.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL),
  $.NSDictionary.dictionaryWithObjectForKey(true, "NSPasteboardURLReadingFileURLsOnlyKey"));
const out = [];
if (urls) for (let i = 0; i < urls.count; i++) out.push(urls.objectAtIndex(i).path.js);
JSON.stringify(out);`;

// macOS: puts the file at argv[0] on the general pasteboard, as Finder's ⌘C does.
const CLIPBOARD_SET = `ObjC.import("AppKit");
function run(argv) {
  const pb = $.NSPasteboard.generalPasteboard;
  pb.clearContents;
  if (!pb.writeObjects($.NSArray.arrayWithObject($.NSURL.fileURLWithPath(argv[0])))) throw new Error("Couldn't write to the clipboard");
}`;

// The ssh target behind a Herdr machine name (hc machine ls: "dev@host" or an ssh-config alias).
async function sshTarget(machine) {
  const r = await hc(["machine", "ls", "--json"]);
  const m = JSON.parse(r.stdout || "{}").machines?.find(x => x.name === machine);
  if (!m?.target) throw new Error(`No ssh address for machine ${machine}`);
  return m.target;
}

// Interface text: Russian when macOS is set to Russian, else English (see init).
const STRINGS = {
  en: {
    pasteHere: "Paste here", pasteInto: "Paste into this folder", pasteBeside: "Paste here",
    copyFile: () => "Copy", copied: (n) => `Copied ${n}`, copying: (n) => `Copying ${n}…`,
    copiedBody: "Paste it in Finder, or into a folder here (⌘V).", copyFailed: (n) => `Couldn't copy ${n}`,
    download: "Download", downloadFolder: "Download",
    copyPath: "Copy path", reveal: "Reveal in Finder", delete: "Delete…",
    pathCopied: "Path copied", nothingToPaste: "Nothing to paste",
    nothingToPasteBody: "Copy a file or folder in Finder (⌘C), then choose Paste.",
    tooDangerous: (p) => `Refusing to delete ${p}`, deleted: (n) => `Deleted ${n}`,
    downloadFailed: (n) => `Couldn't download ${n}`, uploadFailed: (n) => n ? `Couldn't upload ${n}` : "Couldn't upload",
    deleteFailed: (n) => `Couldn't delete ${n}`, failed: "Something went wrong", code: (c) => `exit code ${c}`,
    items: (n) => `${n} ${n === 1 ? "item" : "items"}`, downloaded: (n) => `Downloaded ${n}`, uploaded: (n) => `Uploaded ${n}`,
    askDelete: (dir, n) => `Delete ${dir ? "folder" : "file"} “${n}”?`,
    deleteDetail: (dir) => dir ? "The folder and everything in it will be deleted. This can't be undone." : "This can't be undone.",
    cancel: "Cancel", confirmDelete: "Delete",
    uploading: (n) => `Uploading ${n}…`, downloading: (n) => `Downloading ${n}…`, transferring: (n) => `Transferring ${n}…`,
    source: "Source", preview: "Preview", openInPreview: "Open in Preview", loadingImage: "Loading image…",
    imageTooBig: (n) => `Image is too large to preview (${n})`, imageFailed: "Couldn't show this image",
    newFile: "New file…", newFolder: "New folder…", rename: "Rename…", moveToTrash: "Delete",
    newFileTitle: "New file", newFolderTitle: "New folder", renameTitle: (n) => `Rename “${n}”`,
    nameLabel: "Name", create: "Create", save: "Rename", in: (p) => `In ${p}`,
    badName: "Enter a name without “/”", badWinName: "A name can't contain \\ / : * ? \" < > |", exists: (n) => `“${n}” already exists`,
    created: (n) => `Created ${n}`, renamed: (a, b) => `Renamed ${a} → ${b}`, trashed: (n) => `Moved ${n} to the Trash`,
    createFailed: (n) => `Couldn't create ${n}`, renameFailed: (n) => `Couldn't rename ${n}`, trashFailed: (n) => `Couldn't move ${n} to the Trash`,
    remoteDelete: "This machine has no Trash: it will be deleted permanently.",
  },
  ru: {
    pasteHere: "Вставить сюда", pasteInto: "Вставить в эту папку", pasteBeside: "Вставить рядом",
    copyFile: () => "Скопировать", copied: (n) => `Скопировано: ${n}`, copying: (n) => `Копируется ${n}…`,
    copiedBody: "Вставьте в Finder или в папку здесь (⌘V).", copyFailed: (n) => `Не удалось скопировать ${n}`,
    download: "Скачать", downloadFolder: "Скачать",
    copyPath: "Скопировать путь", reveal: "Показать в Finder", delete: "Удалить…",
    pathCopied: "Путь скопирован", nothingToPaste: "Нечего вставить",
    nothingToPasteBody: "Скопируйте файл или папку в Finder (⌘C), потом выберите «Вставить».",
    tooDangerous: (p) => `Слишком опасный путь: ${p}`, deleted: (n) => `Удалено: ${n}`,
    downloadFailed: (n) => `Не удалось скачать ${n}`, uploadFailed: (n) => n ? `Не удалось загрузить ${n}` : "Не удалось загрузить",
    deleteFailed: (n) => `Не удалось удалить ${n}`, failed: "Не получилось", code: (c) => `код ${c}`,
    items: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "объект" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "объекта" : "объектов"}`,
    downloaded: (n) => `Скачано: ${n}`, uploaded: (n) => `Загружено: ${n}`,
    askDelete: (dir, n) => `Удалить ${dir ? "папку" : "файл"} «${n}»?`,
    deleteDetail: (dir) => dir ? "Папка будет удалена со всем содержимым. Это нельзя отменить." : "Это нельзя отменить.",
    cancel: "Отмена", confirmDelete: "Удалить",
    uploading: (n) => `Загружается ${n}…`, downloading: (n) => `Скачивается ${n}…`, transferring: (n) => `Передаётся: ${n}…`,
    source: "Код", preview: "Просмотр", openInPreview: "Открыть в Просмотре", loadingImage: "Загружается изображение…",
    imageTooBig: (n) => `Изображение слишком большое для просмотра (${n})`, imageFailed: "Не удалось показать изображение",
    newFile: "Новый файл…", newFolder: "Новая папка…", rename: "Переименовать…", moveToTrash: "Удалить",
    newFileTitle: "Новый файл", newFolderTitle: "Новая папка", renameTitle: (n) => `Переименовать «${n}»`,
    nameLabel: "Имя", create: "Создать", save: "Переименовать", in: (p) => `В папке ${p}`,
    badName: "Введите имя без «/»", badWinName: "Имя не может содержать \\ / : * ? \" < > |", exists: (n) => `«${n}» уже существует`,
    created: (n) => `Создано: ${n}`, renamed: (a, b) => `Переименовано: ${a} → ${b}`, trashed: (n) => `В Корзине: ${n}`,
    createFailed: (n) => `Не удалось создать ${n}`, renameFailed: (n) => `Не удалось переименовать ${n}`, trashFailed: (n) => `Не удалось переместить ${n} в Корзину`,
    remoteDelete: "На этой машине нет Корзины: удаление навсегда.",
  },
};
const WIN_STRINGS = {
  en: { copiedBody: "Paste it in File Explorer, or into a folder here (Ctrl+V).",
    reveal: "Show in Explorer", trashed: (n) => `Moved ${n} to the Recycle Bin`,
    trashFailed: (n) => `Couldn't move ${n} to the Recycle Bin`, openInPreview: "Open",
    nothingToPasteBody: "Copy a file or folder in File Explorer (Ctrl+C), then choose Paste." },
  ru: { copiedBody: "Вставьте в Проводнике или в папку здесь (Ctrl+V).",
    reveal: "Показать в Проводнике", openInPreview: "Открыть",
    nothingToPasteBody: "Скопируйте файл или папку в Проводнике (Ctrl+C), потом выберите «Вставить»." },
};
const T = () => {
  const lang = STRINGS[shared(LANG_KEY)] ? shared(LANG_KEY) : "en";
  return WINLOCAL() ? { ...STRINGS[lang], ...WIN_STRINGS[lang] } : STRINGS[lang];
};

// Previews: Markdown is drawn formatted (with a Source toggle); images are copied into the
// app folder first, because image() only reads from there, and the formats GPUI can't draw
// are turned into PNG with sips.
const MARKDOWN = /\.(md|markdown|mdx)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|tiff?|heic|heif|avif)$/i;
const CONVERT = /\.(ico|tiff?|heic|heif|avif)$/i;
const PREVIEW_DIR = "data/files-bridge/preview";
const CLIP_DIR = "data/files-bridge/clip";
const MAX_IMAGE = 50 * 1024 * 1024;
// Preview Plus (linziyanleo/herdr-mods), when the layout pairs it with this panel in a stack
// (this block's props.previewStack names the stack, its child "preview-plus" shows the file):
// Markdown, PNG/JPEG/WebP/SVG images and PDFs open there. It reads media only from this
// computer, so a remote image or PDF is copied here first. Everything else stays in this panel.
const PP_TARGET = "preview-plus.target";
const PP_MARKDOWN = /\.(md|markdown)$/i;
const PP_MEDIA = /\.(png|jpe?g|webp|svg|pdf)$/i;
const bytesText = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;

const parentOf = path => path.slice(0, path.lastIndexOf("/")) || "/";

// Windows: an image's size, and a PNG copy for formats GPUI can't draw (ICO, TIFF).
async function winImage(file, png) {
  const save = png ? `$i.Save(${psq(native(png))}, [System.Drawing.Imaging.ImageFormat]::Png); ` : "";
  const r = await ps(`Add-Type -AssemblyName System.Drawing; $i = [System.Drawing.Image]::FromFile(${psq(native(file))}); try { ${save}'{0} {1}' -f $i.Width, $i.Height } finally { $i.Dispose() }`);
  if (r.code !== 0) throw new Error(T().imageFailed);
  const [w, h] = r.stdout.trim().split(" ").map(Number);
  return { w: w || null, h: h || null };
}

// A menu row is [action, label, icon, shortcut?]; null draws a divider; a null icon leaves the
// slot empty so labels align.
// Clipboard actions first (what is used most), then the one transfer or reveal, then rename,
// then the one destructive action, alone and in red.
// Copy as a file needs this computer's clipboard: Windows (PowerShell) or macOS (osascript).
const CAN_CLIP = () => WINLOCAL() || window()?.platform === "macos";
const PASTE_KEY = () => window()?.platform === "macos" ? "⌘V" : "Ctrl+V";
const SHOW_ICON = () => WINLOCAL() ? "folder.svg" : "finder.svg";
const MENU = (target, t = T()) => target.root
  ? [["paste", t.pasteHere, "paste.svg", PASTE_KEY()], ["copy", t.copyPath, "link.svg"], null,
     ["new-file", t.newFile, "file-plus.svg"], ["new-folder", t.newFolder, "folder-plus.svg"]]
  : [
      // The file itself on the clipboard, for Finder / File Explorer or Paste here.
      ...(CAN_CLIP() ? [["copy-file", t.copyFile(target.dir), "copy.svg"]] : []),
      // A link, not a second copy glyph: the path is an address, and two identical glyphs on
      // the top two rows would invite the wrong one.
      ["copy", t.copyPath, "link.svg"],
      // On a folder: into it; on a file: beside it.
      ["paste", t.pasteHere, "paste.svg", PASTE_KEY()],
      // Another machine: download it here. This computer: show it in Explorer/Finder instead.
      target.on ? ["download", target.dir ? t.downloadFolder : t.download, "download.svg"] : ["reveal", t.reveal, SHOW_ICON()],
      null,
      ["rename", t.rename, "square-pen.svg"],
      null,
      // Here: the Trash (Put Back works); another machine has none, so it asks and deletes.
      target.on ? ["delete", t.delete, "trash.svg"] : ["trash", t.moveToTrash, "trash.svg"],
    ];
// A name typed for a new entry or a rename: one path component.
// A folder on Windows also refuses \ : * ? " < > | (a \ would be a path into another folder).
const validName = (n, win) => n !== "" && n !== "." && n !== ".." && !/[\/\u0000-\u001f]/.test(n) && !(win && /[\\:*?"<>|]/.test(n));
// Run on the entry's machine. Each refuses to replace what is there (exit 17).
const MAKE_FILE = 'set -C; [ -e "$1" ] || [ -L "$1" ] && exit 17; : > "$1"';
const MAKE_FOLDER = '[ -e "$1" ] || [ -L "$1" ] && exit 17; mkdir -- "$1"';
const MOVE = '[ -e "$2" ] || [ -L "$2" ] && exit 17; mv -- "$1" "$2"';
const menuHeight = list => list.reduce((h, it) => h + (it ? MENU_ROW : 9), 10);

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const cwd = pane?.cwd || f?.cwd || space?.folder;
  return { cwd: !on && WINLOCAL() ? fwd(cwd) : cwd, on };
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;
const DIR = "mods/files-bridge";

// Material Icon Theme's rules, as VS Code applies them: names match case-insensitively; a
// path rule (".github/workflows") beats a name, a name beats an extension, and the longest
// extension wins ("spec.ts" over "ts"). Light themes check the theme's light table first.
const bare = name => name.replace(/^__(.+)__$/, "$1").replace(/^[._-]/, "");
const opened = id => id.endsWith("_light") ? `${id.slice(0, -6)}-open_light` : `${id}-open`;
function lookup(table, key, dark) { return (dark ? undefined : ICONS.light[table][key]) ?? ICONS[table][key]; }
function icon(path, dir, open, dark) {
  const parts = path.toLowerCase().split("/"), name = parts[parts.length - 1];
  const table = dir ? "folderNames" : "fileNames", find = key => lookup(table, key, dark) ?? (dir ? lookup(table, bare(key), dark) : undefined);
  let id;
  for (let i = 0; !id && i < parts.length - 1; i++) id = find(parts.slice(i).join("/"));
  if (dir) {
    id ??= find(name) ?? ICONS.folder;
    return `${DIR}/icons/${open ? opened(id) : id}.svg`;
  }
  id ??= lookup(table, name, dark);
  for (let dot = name.indexOf("."); !id && dot !== -1; dot = name.indexOf(".", dot + 1)) id = lookup("fileExtensions", name.slice(dot + 1), dark);
  return `${DIR}/icons/${id ?? ICONS.file}.svg`;
}

async function directory(path, on) {
  if (!on && WINLOCAL()) {
    // As Herdr's shipped Files panel: UTF-8 output, the path quoted into the script, directory links as folders.
    const r = await ps("& { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } " + psq(native(path)));
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  }
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ] && [ ! -L "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "files", path], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    if (props()?.ask) return this.initAsk(cx);
    // The menu's keyboard row: none after a right-click (only the pointer's row lights up, on
    // hover), the first after Shift+F10 / the Menu key, which need a place to start.
    if (props()?.menu || props()?.confirm) { this.at = props()?.keys ? 0 : -1; this.handle = cx.focus_handle(); this.handle.focus(); return; }
    // Which panel a menu choice is for: the one that opened the menu.
    this.me = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.jobs = [];
    // Windows: the Downloads folder wherever it was moved (OneDrive, another drive); until it is
    // known, and on macOS, ~/Downloads.
    if (WINLOCAL()) cx.spawn(async () => {
      const r = await ps("(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path").catch(() => null);
      const path = r?.code === 0 ? r.stdout.trim() : "";
      if (/^[A-Za-z]:[\\/]|^\\\\/.test(path)) this.downloads = fwd(path);
    });
    // ⌘V pastes into the selected row's folder: the panel takes the keyboard when clicked, or
    // with Tab. The arrow keys move the selection (see treeKey), scrolled into view through
    // treeScroll; treeBounds, the tree's place in the window, is where a keyboard-opened menu goes.
    this.keys = cx.focus_handle();
    this.treeScroll = ScrollHandle.new();
    this.treeBounds = null;
    const previews = `${APP()}/${PREVIEW_DIR}`;
    (WINLOCAL()
      ? ps(`$d = ${psq(previews)}; [void][IO.Directory]::CreateDirectory($d); Get-ChildItem -LiteralPath $d -Force | Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-60) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue`)
      : exec("sh", ["-c", 'mkdir -p "$1" && find "$1" -mindepth 1 -mmin +60 -delete', "clean", previews])).catch(() => {});
    // Remote files copied to the clipboard are staged here; kept a day so a later paste still finds them.
    if (WINLOCAL()) ps(`$d = ${psq(`${APP()}/${CLIP_DIR}`)}; if (Test-Path -LiteralPath $d) { Get-ChildItem -LiteralPath $d -Force | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }`).catch(() => {});
    else if (window()?.platform === "macos") exec("find", [`${APP()}/${CLIP_DIR}`, "-mindepth", "1", "-maxdepth", "1", "-mtime", "+0", "-exec", "rm", "-rf", "{}", "+"]).catch(() => {});
    this.selected = null; // { path, dir } inside the shown folder
    cx.spawn(async cx => {
      let lang;
      if (WINLOCAL()) {
        const r = await ps("(Get-UICulture).Name").catch(() => null);
        lang = /^ru/i.test(r?.stdout?.trim() ?? "") ? "ru" : "en";
      } else {
        const r = await exec("defaults", ["read", "-g", "AppleLanguages"]).catch(() => null);
        lang = /^\W*"?ru/m.test(r?.stdout?.split("\n").find(l => /\w/.test(l) && !/^\s*\(/.test(l)) ?? "") ? "ru" : "en";
      }
      if (shared(LANG_KEY) !== lang) setShared(LANG_KEY, lang);
    });
    cx.timer.every(1000, cx => this.poll(cx));
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.refresh(cx);
    cx.timer.every(10000, cx => this.refresh(cx));
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async cx => {
      try { while (this.watched === root) { await watchFolder(root); if (this.watched === root) this.refresh(cx); } }
      catch { if (this.watched === root) this.watched = null; }
    });
  }

  async loadFolder(path, context) {
    const on = this.on, root = this.root;
    const entries = (await directory(path ? `${root}/${path}` : root, on)).filter(e => !TEMP.test(e.name));
    if (key() !== context || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    if (this.loading) return;
    const { cwd, on } = location(), context = key();
    if (context !== this.context) {
      this.context = context; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set();
      this.pending = new Set(); this.marks = {}; this.selected = null; this.show(null); this.watched = null; this.error = null; this.limited = false;
    }
    if (!cwd) return;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        for (const path of ["", ...this.folders]) await this.loadFolder(path, context);
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        const marks = {};
        if (top?.code === 0) {
          // Writes nothing under .git (index lock, fsmonitor cookie): the folder watch would refresh again.
          const status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal"], { cwd, on }).catch(() => null);
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${top.stdout.trim()}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        }
        if (key() !== context) return;
        this.marks = marks; this.error = null; this.watch(cwd, cx);
      } catch (e) { if (key() === context) this.error = String(e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (key() === context) this.error = String(e); }
          finally { this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    this.md = null; this.source = false;
    if (this.img) { rmHere(parentOf(this.img.abs)).catch(() => {}); this.img = null; }
    if (!path || !cx) return;
    if (IMAGE.test(path)) return this.showImage(path, cx);
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(`${root}/${path}`, { on });
        if (this.file !== path || key() !== context) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        if (MARKDOWN.test(path)) this.md = text.length > 400000 ? text.slice(0, 400000) : text;
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          font_family: settings().font_family, font_size: 12,
          // Comments in `muted`: `dim` measured 3.3:1 on the panel, under WCAG AA's 4.5:1.
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.muted, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && key() === context) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  // A copy of src (on machine `on`) in this mod's preview folder, here; its absolute path.
  async stage(src, on) {
    const size = here(on)
      ? await ps(`$ErrorActionPreference = 'Stop'; (Get-Item -LiteralPath ${psq(src)}).Length`)
      : await exec("sh", ["-c", 'wc -c < "$1"', "size", src], { on });
    if (size.code !== 0) throw new Error((size.stderr || T().imageFailed).trim());
    const bytes = Number(size.stdout.trim());
    if (bytes > MAX_IMAGE) throw new Error(T().imageTooBig(bytesText(bytes)));
    const dir = `${APP()}/${PREVIEW_DIR}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    await mkdirHere(dir);
    const file = `${dir}/${src.split("/").pop()}`;
    // Windows: its own OpenSSH scp (messages on stdout) and Copy-Item.
    const copy = WINLOCAL()
      ? on
        ? await ps(`$s = Join-Path $env:SystemRoot 'System32\\OpenSSH\\scp.exe'; & $s -p -o BatchMode=yes -o ConnectTimeout=15 ${psq(`${await sshTarget(on)}:${src}`)} ${psq(file)} 2>&1 | ForEach-Object { "$_" }; exit $LASTEXITCODE`)
        : await ps(`$ErrorActionPreference = 'Stop'; Copy-Item -LiteralPath ${psq(src)} -Destination ${psq(file)}`)
      : on
        ? await exec("scp", ["-p", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", `${await sshTarget(on)}:${src}`, file])
        : await exec("cp", [src, file]);
    if (copy.code !== 0) { await rmHere(dir).catch(() => {}); throw new Error((copy.stderr || copy.stdout || T().imageFailed).trim()); }
    return { file, bytes };
  }

  // Shows the file in the paired Preview Plus; false when it isn't paired or isn't for it.
  handoff(path, cx) {
    const stack = props()?.previewStack, markdown = PP_MARKDOWN.test(path);
    if (!stack || (!markdown && !PP_MEDIA.test(path))) return false;
    const abs = `${this.root}/${path}`, on = this.on ?? null, root = this.root;
    const go = (target) => {
      const f = focused(), space = f?.space ?? spaces().find(s => s.active)?.id;
      if (!space) return;
      setShared(PP_TARGET, { ...(shared(PP_TARGET) ?? {}), [space]: target });
      run("layout.select", { stack, child: "preview-plus" });
    };
    if (markdown || !on) { go({ file: abs, root, on: markdown ? on : null }); return true; }
    cx.spawn(async () => {
      try { const { file } = await this.stage(abs, on); go({ file, root: parentOf(file), on: null }); }
      catch (e) { notify({ title: T().imageFailed, body: String(e.message ?? e), level: "error" }); }
    });
    return true;
  }

  // An image: copied into the app folder (scp from a remote machine), converted when GPUI
  // can't draw its format, measured with sips, then drawn fitted to the panel.
  showImage(path, cx) {
    const context = this.context, root = this.root, on = this.on ?? null, src = `${root}/${path}`;
    const ext = path.split(".").pop().toLowerCase(), id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    cx.spawn(async cx => {
      let file = null;
      try {
        const staged = await this.stage(src, on), dir = parentOf(staged.file), bytes = staged.bytes;
        file = `${dir}/${id}.${ext}`;
        await mvHere(staged.file, file);
        let w = null, h = null;
        if (WINLOCAL()) {
          // System.Drawing reads ICO and TIFF (turned into PNG here); HEIC and AVIF it can't.
          if (CONVERT.test(path)) {
            if (!/\.(ico|tiff?)$/i.test(path)) throw new Error(T().imageFailed);
            const png = `${dir}/${id}.png`;
            ({ w, h } = await winImage(file, png));
            await rmHere(file);
            file = png;
          } else if (ext !== "svg") {
            ({ w, h } = await winImage(file).catch(() => ({ w: null, h: null })));
          }
        } else if (CONVERT.test(path)) {
          const png = `${dir}/${id}.png`;
          const c = await exec("sips", ["-s", "format", "png", file, "--out", png]);
          await rmHere(file);
          file = png;
          if (c.code !== 0) throw new Error(T().imageFailed);
        }
        if (ext !== "svg" && !WINLOCAL()) {
          const d = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
          w = Number(d.stdout.match(/pixelWidth:\s*(\d+)/)?.[1]) || null;
          h = Number(d.stdout.match(/pixelHeight:\s*(\d+)/)?.[1]) || null;
        }
        if (this.file !== path || key() !== context) { await rmHere(parentOf(file)); return; }
        this.img = { rel: file.slice(APP().length + 1), abs: file, local: on ? null : src, w, h, bytes };
      } catch (e) {
        if (file) rmHere(parentOf(file)).catch(() => {});
        if (this.file === path && key() === context) this.fileError = String(e.message ?? e);
      } finally { cx.notify(); }
    });
  }

  // What an open file shows: an image, formatted Markdown, or the read-only code view.
  preview(t) {
    const img = this.img;
    if (img) {
      const room = { w: (this.size?.width ?? 360) - 32, h: (this.size?.height ?? 480) - 42 - 34 - 32 - (this.jobs.length ? 30 : 0) };
      const k = img.w && img.h ? Math.min(1, room.w / img.w, room.h / img.h) : null;
      const info = [img.w && `${img.w}×${img.h}`, bytesText(img.bytes), k !== null && k < 1 && `${Math.round(k * 100)}%`].filter(Boolean).join(" · ");
      return v_flex().flex_1().min_h(0)
        .child(div().id("files-image").flex_1().min_h(0).p(16).flex().items_center().justify_center().overflow_hidden().bg(t.canvas)
          .child(k !== null ? image(img.rel).w(Math.max(1, img.w * k)).h(Math.max(1, img.h * k)) : image(img.rel).size_full()))
        .child(h_flex().h(34).flex_none().px(14).gap(8).items_center().border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
          .child(div().flex_1().min_w(0).truncate().child(info))
          .child(div().id("files-open-preview").px(8).py(3).rounded(6).cursor_pointer().text_color(t.muted)
            .hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => (WINLOCAL() ? exec("explorer", [native(img.local ?? img.abs)]) : exec("open", ["-a", "Preview", img.local ?? img.abs])).catch(() => {}))
            .child(T().openInPreview)));
    }
    if (this.md !== null && !this.source) {
      return div().id("files-md").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14).text_size(13.5)
        .child(TextView.markdown(`md-${this.file}`, this.md).selectable(true));
    }
    if (this.code) return Editor.new(this.code).flex_1().min_h(0);
    return div().p(12).text_color(t.muted).child(this.fileError || (IMAGE.test(this.file) ? T().loadingImage : "Loading file…"));
  }

  // path: inside the shown folder ("" for the folder itself). at: window pixels, else the pointer.
  // keys: opened from the keyboard, so its first row starts highlighted.
  openMenu(path, dir, at = null, keys = false) {
    const target = path
      ? { path: `${this.root}/${path}`, name: path.split("/").pop(), dir, on: this.on ?? null, from: this.me }
      : { path: this.root, name: this.root.split("/").pop(), dir: true, root: true, on: this.on ?? null, from: this.me };
    openOverlay({ mod: "files-bridge", kind: "popup", width: 250, height: menuHeight(MENU(target)), props: { menu: target, keys }, ...(at ? { at } : {}) });
  }

  // The tree's rows as drawn, top to bottom (same order and limits as rows()): what the arrow
  // keys walk through. parent is the row's folder, "" at the top.
  visible(prefix = "", depth = 0, out = []) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      out.push({ path, dir: entry.dir, parent: prefix });
      if (entry.dir && this.folders.has(path)) this.visible(path, depth + 1, out);
    }
    return out;
  }

  // Keys in the tree, as in File Explorer and VS Code: ↑/↓ move, Home/End jump, → opens a folder
  // (then steps into it), ← closes it (then steps out to its folder), Enter opens the row as a
  // click does, Shift+F10 or the Menu key opens the right-click menu under it. False: not ours.
  treeKey(k, cx) {
    const list = this.visible();
    const at = this.selected ? list.findIndex(r => r.path === this.selected.path) : -1, row = list[at];
    let to = null;
    if (k === "shift-f10" || k === "menu") {
      if (!this.root) return false;
      this.openMenu(row ? row.path : "", row ? row.dir : true, this.rowPoint(at), true);
      return true;
    }
    if (!list.length) return false;
    if (k === "down") to = at < 0 ? 0 : Math.min(at + 1, list.length - 1);
    else if (k === "up") to = at < 0 ? list.length - 1 : Math.max(at - 1, 0);
    else if (k === "home") to = 0;
    else if (k === "end") to = list.length - 1;
    else if (k === "right" && row?.dir) {
      if (!this.folders.has(row.path)) this.toggle(row.path, cx);
      else if (list[at + 1]?.parent === row.path) to = at + 1;
    } else if (k === "left" && row) {
      if (row.dir && this.folders.has(row.path)) this.toggle(row.path, cx);
      else if (row.parent) to = list.findIndex(r => r.path === row.parent);
    } else if (k === "enter" && row) {
      if (row.dir) this.toggle(row.path, cx); else this.handoff(row.path, cx) || this.show(row.path, cx);
    } else return false;
    if (to !== null && to >= 0) {
      this.selected = { path: list[to].path, dir: list[to].dir };
      this.treeScroll.scroll_to_item(to);
    }
    cx.notify();
    return true;
  }

  // Under row `index` of the tree (-1: its top), in window pixels; null until the pointer has
  // crossed the tree once, and then the menu opens at the pointer.
  rowPoint(index) {
    const b = this.treeBounds;
    if (!b) return null;
    const z = settings().zoom || 1;
    const top = 6 + (index < 0 ? 0 : (index + 1) * 28) - this.treeScroll.offset().y;
    return { x: b.x + 28 * z, y: b.y + Math.max(0, Math.min(top, b.height / z)) * z };
  }

  // From a preview back to the tree, the selected row scrolled into view.
  back(cx) {
    this.show(null);
    const i = this.selected ? this.visible().findIndex(r => r.path === this.selected.path) : -1;
    if (i >= 0) this.treeScroll.scroll_to_item(i);
    cx.notify();
  }

  // A choice made in the menu or the confirmation, for this panel.
  take(cx) {
    const req = shared(REQUEST);
    if (!req || req.from !== this.me || req.id === this.lastRequest) return;
    this.lastRequest = req.id;
    setShared(REQUEST, null);
    const { action, path, name, dir, on } = req;
    if (action === "delete") {
      openOverlay({ mod: "files-bridge", kind: "dialog", width: 420, height: 176, props: { confirm: { path, name, dir, on, from: this.me } } });
      return;
    }
    if (action === "new-file" || action === "new-folder" || action === "rename") {
      // New entries go into the folder clicked, or beside the file clicked.
      const folder = action === "rename" ? parentOf(path) : dir ? path : parentOf(path);
      openOverlay({ mod: "files-bridge", kind: "dialog", width: 440, height: 214,
        props: { ask: { kind: action, folder, path, name, dir, on, from: this.me } } });
      return;
    }
    cx.spawn(async cx => {
      try {
        if (action === "copy-file") {
          // Here: straight to the clipboard. Remote: fetched into CLIP_DIR first (see poll).
          if (on) await this.download(path, name, dir, on, true);
          else await this.clip(path, name);
        } else if (action === "copy") {
          const text = on ? path : native(path);
          if (window()?.platform === "windows") {
            const r = await ps(`Set-Clipboard -Value ${psq(text)}`);
            if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
          } else await exec("sh", ["-c", 'printf %s "$1" | pbcopy', "copy", path]);
          notify({ title: T().pathCopied, body: text, level: "info", timeout: 2500 });
        } else if (action === "reveal") {
          // Explorer exits 1 even when it worked.
          if (WINLOCAL()) await exec("explorer", [`/select,${native(path)}`]);
          else await exec("open", ["-R", path]);
        } else if (action === "download") {
          await this.download(path, name, dir, on);
        } else if (action === "paste") {
          await this.paste(dir ? path : parentOf(path), on);
        } else if (action === "trash") {
          if (on || path === this.root || path.split("/").filter(Boolean).length < 2) throw new Error(T().tooDangerous(path));
          const r = WINLOCAL()
            ? await ps(`Add-Type -AssemblyName Microsoft.VisualBasic; $p = ${psq(native(path))}; if (Test-Path -LiteralPath $p -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }`)
            : await exec("trash", [path]);
          if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
          notify({ title: T().trashed(name), body: path.replace(HOME(), "~"), level: "success", timeout: 4000 });
          if (this.file && `${this.root}/${this.file}`.startsWith(path)) this.show(null);
          this.refresh(cx);
        } else if (action === "create-file" || action === "create-folder") {
          const target = `${req.folder}/${req.value}`;
          const r = here(on)
            ? await ps(`$ErrorActionPreference = 'Stop'; ` + (action === "create-file" ? WIN_MAKE_FILE : WIN_MAKE_FOLDER)(target))
            : await exec("sh", ["-c", action === "create-file" ? MAKE_FILE : MAKE_FOLDER, "make", target], { on });
          if (r.code === 17) throw new Error(T().exists(req.value));
          if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
          notify({ title: T().created(req.value), body: on ? `${on}:${target}` : target.replace(HOME(), "~"), level: "success", timeout: 3000 });
          this.reveal(target, action === "create-folder");
          this.refresh(cx);
        } else if (action === "rename-yes") {
          const target = `${parentOf(path)}/${req.value}`;
          if (target === path) return;
          const r = here(on)
            ? await ps(`$ErrorActionPreference = 'Stop'; ` + WIN_MOVE(path, target))
            : await exec("sh", ["-c", MOVE, "move", path, target], { on });
          if (r.code === 17) throw new Error(T().exists(req.value));
          if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
          notify({ title: T().renamed(name, req.value), body: on ? `${on}:${target}` : target.replace(HOME(), "~"), level: "success", timeout: 3000 });
          if (this.file && `${this.root}/${this.file}` === path) this.show(null);
          this.reveal(target, dir);
          this.refresh(cx);
        } else if (action === "delete-yes") {
          // Never the shown folder itself, the home folder or a root-level path.
          if (path === this.root || path.split("/").filter(Boolean).length < 2) throw new Error(T().tooDangerous(path));
          const r = here(on)
            ? await ps(`$ErrorActionPreference = 'Stop'; Remove-Item -LiteralPath ${psq(path)} -Recurse -Force`, 600000)
            : await exec("rm", ["-rf", "--", path], { on });
          if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
          notify({ title: T().deleted(name), body: on ? `${on}:${path}` : path, level: "success", timeout: 4000 });
          if (this.file && `${this.root}/${this.file}`.startsWith(path)) this.show(null);
          this.refresh(cx);
        }
      } catch (e) {
        const what = { "copy-file": T().copyFailed?.(name), download: T().downloadFailed(name), paste: T().uploadFailed(), "delete-yes": T().deleteFailed(name),
          trash: T().trashFailed(name), "create-file": T().createFailed(req.value), "create-folder": T().createFailed(req.value),
          "rename-yes": T().renameFailed(name) }[action] ?? T().failed;
        notify({ title: what, body: String(e.message ?? e), level: "error" });
      }
      cx.notify();
    });
  }

  // Files copied in Finder, uploaded into folder (absolute, on the machine `on`).
  async paste(folder, on) {
    // Windows: files copied in File Explorer (Ctrl+C) are the clipboard's file drop list.
    const r = WINLOCAL()
      ? await ps("ConvertTo-Json -Compress -InputObject @(Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName })")
      : await exec("osascript", ["-l", "JavaScript", "-e", CLIPBOARD]);
    const files = r.code === 0 ? [].concat(JSON.parse(r.stdout.trim() || "[]") ?? []).filter(Boolean).map(fwd) : [];
    if (!files.length) return notify({ title: T().nothingToPaste, body: T().nothingToPasteBody, level: "warning", timeout: 5000 });
    await this.upload(files, folder, on);
  }

  // ⌘V: into the selected folder, beside the selected file, else into the shown folder.
  pasteKey(cx) {
    if (!this.root) return;
    const sel = this.selected;
    const folder = !sel ? this.root : sel.dir ? `${this.root}/${sel.path}` : parentOf(`${this.root}/${sel.path}`);
    const on = this.on ?? null;
    cx.spawn(async cx => {
      try { await this.paste(folder, on); }
      catch (e) { notify({ title: T().uploadFailed(), body: String(e.message ?? e), level: "error" }); }
      cx.notify();
    });
  }

  // A new or renamed entry: its folders open in the tree and it is selected.
  reveal(abs, dir) {
    if (!abs.startsWith(`${this.root}/`)) return;
    const rel = abs.slice(this.root.length + 1), parts = rel.split("/");
    for (let i = 1; i < parts.length; i++) this.folders.add(parts.slice(0, i).join("/"));
    this.selected = { path: rel, dir };
  }

  // Puts a file or folder on this computer on the clipboard, as Ctrl+C in File Explorer or ⌘C in
  // Finder does.
  async clip(path, name) {
    const r = WINLOCAL()
      ? await ps(`$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath ${psq(native(path))}`)
      : await exec("osascript", ["-l", "JavaScript", "-e", CLIPBOARD_SET, path]);
    if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
    notify({ title: T().copied(name), body: T().copiedBody, level: "success", timeout: 4000 });
  }

  // clip: a remote file for the clipboard, fetched into its own folder under CLIP_DIR.
  async download(path, name, dir, on, clip = false) {
    const src = on ? `${await sshTarget(on)}:${path}` : path;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const status = `${APP()}/data/files-bridge/${id}`;
    const target = clip ? `${APP()}/${CLIP_DIR}/${id}` : this.downloads ?? `${HOME()}/Downloads`;
    if (WINLOCAL()) await winDetached("fetch", { status, mode: on ? "scp" : "cp", src, dir: target, name, isDir: Boolean(dir) });
    else {
      const r = await exec("sh", ["-c", FETCH, "fetch", src, target, name, status, on ? "scp" : "cp", dir ? "1" : "0"]);
      if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
    }
    this.jobs.push({ kind: clip ? "clip" : "download", status, name, dir: target });
  }

  // Local files into dir on the shown folder's machine: into a temporary folder there
  // first, then into place under free names (PLACE), so nothing is overwritten.
  async upload(files, dir, on) {
    let tmp;
    if (here(on)) {
      tmp = `${dir}/.herdr-upload.${Math.random().toString(36).slice(2, 10)}`;
      const mk = await mkdirHere(tmp);
      if (mk.code !== 0) throw new Error((mk.stderr || `exit ${mk.code}`).trim());
    } else {
      const mk = await exec("mktemp", ["-d", `${dir}/.herdr-upload.XXXXXX`], { on });
      if (mk.code !== 0) throw new Error((mk.stderr || `exit ${mk.code}`).trim());
      tmp = mk.stdout.trim();
    }
    // Never upload into the folder above (or "/") when the temporary folder isn't what was asked for.
    if (!tmp.startsWith(`${dir}/.herdr-upload.`)) throw new Error(`Unexpected temporary folder: ${tmp || "(none)"}`);
    const dest = on ? `${await sshTarget(on)}:${tmp}/` : `${tmp}/`;
    const status = `${APP()}/data/files-bridge/${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      if (WINLOCAL()) await winDetached("send", { status, mode: on ? "scp" : "cp", files, dest });
      else {
        const r = await exec("sh", ["-c", SEND, "send", status, on ? "scp" : "cp", dest, ...files]);
        if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
      }
    } catch (e) {
      await (here(on) ? rmHere(tmp) : exec("rm", ["-rf", "--", tmp], { on })).catch(() => {});
      throw e;
    }
    const name = files.length === 1 ? files[0].split("/").pop() : T().items(files.length);
    this.jobs.push({ kind: "upload", status, name, tmp, dir, on });
  }

  // Finished transfers write their exit code to the status file.
  poll(cx) {
    if (!this.jobs?.length) return;
    cx.spawn(async cx => {
      let changed = false;
      for (const job of [...this.jobs]) {
        const code = await readTextFile(job.status).catch(() => null);
        if (code === null) continue;
        this.jobs = this.jobs.filter(j => j !== job);
        changed = true;
        const ok = code.trim() === "0";
        const log = (await readTextFile(`${job.status}.log`).catch(() => null))?.trim();
        const fail = log?.split("\n").pop() || T().code(code.trim());
        if (job.kind === "clip") {
          const dest = await readTextFile(`${job.status}.dest`).catch(() => null);
          try {
            if (!ok || !dest) throw new Error(fail);
            await this.clip(dest, job.name);
          } catch (e) { notify({ title: T().copyFailed(job.name), body: String(e.message ?? e), level: "error" }); }
        } else if (job.kind === "download") {
          const dest = (await readTextFile(`${job.status}.dest`).catch(() => null)) || `${job.dir}/${job.name}`;
          if (ok) notify({ title: T().downloaded(dest.split("/").pop()), body: dest.replace(HOME(), "~"), level: "success", timeout: 6000 });
          else notify({ title: T().downloadFailed(job.name), body: fail, level: "error" });
        } else {
          try {
            if (!ok) throw new Error(fail);
            const r = here(job.on)
              ? await ps(`& ${psq(WIN_SCRIPT())} -Op place -Tmp ${psq(job.tmp)} -Dir ${psq(job.dir)}`)
              : await exec("sh", ["-c", PLACE, "place", job.tmp, job.dir], { on: job.on });
            if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
            const names = r.stdout.trim().split("\n").filter(Boolean);
            notify({ title: T().uploaded(names.length === 1 ? names[0] : T().items(names.length)),
              body: job.on ? `${job.on}:${job.dir}` : job.dir.replace(HOME(), "~"), level: "success", timeout: 6000 });
          } catch (e) {
            notify({ title: T().uploadFailed(job.name), body: String(e.message ?? e), level: "error" });
          }
          await (here(job.on) ? rmHere(job.tmp) : exec("rm", ["-rf", "--", job.tmp], { on: job.on })).catch(() => {});
          this.refresh(cx);
        }
        await rmHere(job.status, `${job.status}.log`, `${job.status}.dest`, `${job.status}.json`).catch(() => {});
      }
      if (changed) cx.notify();
    });
  }

  // Files dragged in from Finder: uploaded into dir (a folder inside the shown one, "" for it).
  drop(paths, dir, cx) {
    if (!paths?.length || !this.root) return;
    if (WINLOCAL()) paths = paths.map(fwd);
    const target = dir ? `${this.root}/${dir}` : this.root, on = this.on ?? null;
    cx.spawn(async cx => {
      try { await this.upload(paths, target, on); }
      catch (e) { notify({ title: T().uploadFailed(), body: String(e.message ?? e), level: "error" }); }
      cx.notify();
    });
  }

  menu(t) {
    const target = props().menu, list = MENU(target), items = list.filter(Boolean);
    const choose = it => {
      setShared(REQUEST, { id: `${Date.now()}-${Math.random()}`, action: it[0], ...target });
      closeOverlay(props().overlay);
    };
    return v_flex().id("files-menu").track_focus(this.handle).w_full().p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % items.length;
        else if (e.key === "up") this.at = this.at < 0 ? items.length - 1 : (this.at + items.length - 1) % items.length;
        else if (e.key === "enter") { if (this.at >= 0) choose(items[this.at]); }
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(list.map((it, n) => {
        if (!it) return div().mx(7).my(4).h(1).bg(t.border);
        // As Herdr's own menu: the keyboard's row (↑/↓) on `selected`, the pointer's on `hover`,
        // so the two never look the same; red only for the destructive row. The shortcut hint and
        // the red label take the row's color: at rest `muted` / `ansi1`, on a highlighted row
        // `foreground` / `ansi9`. Measured on the popover: muted 5.3:1 at rest but 4.0:1 on
        // `selected`, ansi1 5.9:1 at rest but 4.5:1 on `selected`; the brighter pair stays above
        // 5.8:1 (WCAG AA 4.5:1). Herdr's `dim` (2.8:1) is never used for text.
        const i = items.indexOf(it), danger = it[0] === "delete" || it[0] === "trash";
        const rest = danger ? t.ansi1 : t.muted, lit = danger ? t.ansi9 : t.foreground;
        const icon = it[2] ? svg(it[2].includes("/") ? it[2] : `${DIR}/${it[2]}`).size(14).flex_none().text_color(danger ? t.ansi1 : t.muted) : div().w(14).flex_none();
        const label = div().flex_1().min_w(0).truncate().child(it[1]);
        return h_flex().id(`fm-${n}`).h(MENU_ROW).px(8).gap(9).rounded(7).items_center().cursor_pointer().text_color(rest)
          .when(i === this.at, el => el.bg(t.selected).text_color(lit)).hover(s => s.bg(t.hover).text_color(lit))
          .on_click(() => choose(it))
          .child(icon)
          .child(danger ? label : label.text_color(t.foreground))
          .when(Boolean(it[3]), el => el.child(div().flex_none().text_size(11).child(it[3])));
      }));
  }

  // A name for a new file or folder, or a new name: Enter creates or renames, Esc cancels.
  initAsk(cx) {
    const a = props().ask, value = a.kind === "rename" ? a.name : "";
    this.text = value; this.askError = null;
    this.input = InputState.new({ value });
    // Renaming a file selects its name without the extension, as Finder does.
    const dot = a.kind === "rename" && !a.dir ? value.lastIndexOf(".") : -1;
    if (value) this.input.set_selected_range({ start: 0, end: dot > 0 ? dot : value.length });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.askError = null; cx.notify(); });
    this.input.on("submit", (_e, cx) => { this.submitAsk(); cx.notify(); });
    this.input.focus();
    cx.timer.after(400, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  submitAsk() {
    const a = props().ask, value = this.text.trim();
    const win = WINLOCAL() && !a.on;
    if (!validName(value, win)) { this.askError = win ? T().badWinName : T().badName; return; }
    const action = { "new-file": "create-file", "new-folder": "create-folder", rename: "rename-yes" }[a.kind];
    setShared(REQUEST, { id: `${Date.now()}-${Math.random()}`, action, ...a, value });
    closeOverlay(props().overlay);
  }

  ask(t) {
    const a = props().ask;
    const title = a.kind === "rename" ? T().renameTitle(a.name) : a.kind === "new-file" ? T().newFileTitle : T().newFolderTitle;
    const where = a.on ? `${a.on}:${a.folder}` : a.folder.replace(HOME(), "~");
    const button = (id, label, primary, act) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .text_size(12.5).cursor_pointer().hover(s => s.opacity(0.88)).on_click(act).child(label);
    return v_flex().id("files-ask").track_focus(this.handle).size_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .child(div().text_size(14).font_semibold().truncate().child(title))
      .child(div().pt(4).text_size(12).text_color(t.muted).truncate().child(T().in(where)))
      .child(div().pt(14).pb(6).text_size(11.5).text_color(t.muted).child(T().nameLabel))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(this.askError ? t.ansi1 : t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().h(18).pt(4).text_size(11.5).text_color(t.ansi1).child(this.askError ?? ""))
      .child(h_flex().flex_1().items_end().justify_end().gap(8)
        .child(button("ask-cancel", T().cancel, false, () => closeOverlay(props().overlay)))
        .child(button("ask-ok", a.kind === "rename" ? T().save : T().create, true, (_e, cx) => { this.submitAsk(); cx.notify(); })));
  }

  // "Delete …?" with the path and the machine; Enter deletes, Esc cancels.
  confirm(t) {
    const c = props().confirm;
    const yes = () => {
      setShared(REQUEST, { id: `${Date.now()}-${Math.random()}`, action: "delete-yes", ...c });
      closeOverlay(props().overlay);
    };
    const button = (id, label, bg, fg, border, act) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(border).bg(bg)
      .text_color(fg).cursor_pointer().hover(s => s.opacity(0.88)).on_click(act).child(label);
    return v_flex().id("files-confirm").track_focus(this.handle).size_full().min_h(0).p(18).gap(10).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "enter") yes();
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
      })
      .child(div().font_semibold().text_size(14).text_color(t.foreground).truncate().child(T().askDelete(c.dir, c.name)))
      .child(div().text_size(12).text_color(t.muted).truncate().child(c.on ? `${c.on}:${c.path}` : c.path))
      .child(div().text_size(12).text_color(t.muted).child(`${c.on ? `${T().remoteDelete} ` : ""}${T().deleteDetail(c.dir)}`))
      .child(h_flex().flex_1().items_end().justify_end().gap(8)
        .child(button("no", T().cancel, t.popover, t.foreground, t.input, () => closeOverlay(props().overlay)))
        .child(button("yes", T().confirmDelete, t.ansi1, t.background, t.ansi1, yes)));
  }

  select(path, dir) {
    this.selected = { path, dir };
    this.keys?.focus();
  }

  rows(prefix, depth, out, t, dark) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      // The selected row has a 1px `ring` outline while the panel has the keyboard, so the arrow
      // keys' place shows; every row keeps a clear 1px border so nothing shifts when it appears.
      const selected = this.selected?.path === path;
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
        .border_1().border_color(selected && this.focusedNow ? t.ring : "#00000000")
        .when(selected, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { this.select(path, entry.dir); entry.dir ? this.toggle(path, cx) : this.handoff(path, cx) || this.show(path, cx); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.select(path, entry.dir); cx.notify(); this.openMenu(path, entry.dir); })
        .on_drop((e, cx) => { cx.stop_propagation(); this.drop(e.paths, entry.dir ? path : prefix, cx); })
        // The chevron stays `dim`: it is a glyph, not text, and needs 3:1 (it measures 3.3:1).
        .child(entry.dir ? svg(`${DIR}/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(image(icon(path, entry.dir, open, dark)).size(16).flex_none())
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t, dark);
    }
    return out;
  }

  render(cx) {
    if (props()?.menu) return this.menu(theme());
    if (props()?.confirm) return this.confirm(theme());
    if (props()?.ask) return this.ask(theme());
    this.take(cx);
    if (key() !== this.context) this.refresh(cx);
    const t = theme(), dark = Boolean(settings().dark);
    this.focusedNow = this.keys.is_focused();
    return v_flex().id("files").track_focus(this.keys).tab_index(0).size_full().min_h(0)
      .on_key_down((e, cx) => {
        const k = e.keystroke;
        if (k === "cmd-v" || (WINLOCAL() && k === "ctrl-v")) { cx.stop_propagation(); this.pasteKey(cx); }
        else if (this.file) { if (k === "escape") { cx.stop_propagation(); this.back(cx); } }
        else if (k === "escape" && this.selected) { cx.stop_propagation(); this.selected = null; cx.notify(); }
        else if (this.treeKey(k, cx)) cx.stop_propagation();
      })
      // Sizes arrive in window points; element sizes are given at zoom 1.
      .on_size_change((size, cx) => {
        const z = settings().zoom || 1, w = size.width / z, h = size.height / z;
        if (w !== this.size?.width || h !== this.size?.height) { this.size = { width: w, height: h }; cx.notify(); }
      })
      // With the keyboard here and no row selected (Tab just landed), the panel's own border shows it.
      .rounded(10).overflow_hidden().bg(t.background).border_1().border_color(this.focusedNow && !this.selected && !this.file ? t.ring : t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => this.back(cx)).child("←")))
        .child(div().font_semibold().child("Files"))
        .child(h_flex().flex_1().min_w(0).gap(6).justify_end().items_center().text_size(12).text_color(t.muted)
          .when(Boolean(this.file), el => el.child(image(icon(this.file, false, false, dark)).size(14).flex_none()))
          .child(div().min_w(0).truncate().child(this.file ?? this.root?.split(/[\\/]/).pop() ?? ""))
          .when(this.md !== null && Boolean(this.file), el => el.child(div().id("files-md-toggle").flex_none().px(8).py(2).ml(4).rounded(6).border_1().border_color(t.border)
            .cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { this.source = !this.source; cx.notify(); })
            .child(this.source ? T().preview : T().source)))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).track_scroll(this.treeScroll)
        .on_mouse_move(e => { this.treeBounds = e.bounds; })
        .on_mouse_down("left", (_e, cx) => { this.selected = null; this.keys.focus(); cx.notify(); })
        .on_mouse_down("right", () => this.root && this.openMenu("", true))
        .on_drop((e, cx) => this.drop(e.paths, "", cx)).children(this.rows("", 0, [], t, dark))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.muted).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.muted).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.preview(t)))
      .when(this.jobs.length > 0, el => el.child(h_flex().h(30).flex_none().px(14).gap(8).items_center().border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
        .child(svg(`${DIR}/spinner.svg`).size(12).flex_none().text_color(t.working).spin(900))
        .child(div().flex_1().min_w(0).truncate().child(this.jobs.length === 1 ? T()[{ upload: "uploading", clip: "copying" }[this.jobs[0].kind] ?? "downloading"](this.jobs[0].name) : T().transferring(this.jobs.length)))));
  }
}
