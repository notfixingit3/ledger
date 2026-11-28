#!/bin/bash
set -e

VERSION="0.1.0"
PLUGINS_DIR="$HOME/.config/opencode/plugins"
DEST_DIR="$PLUGINS_DIR/opencode-ledger"
LEGACY_DEST_FILE="$PLUGINS_DIR/ledger.ts"
REPO="notfixingit3/ledger"
CHANNEL="${LEDGER_CHANNEL:-stable}"
YES=0
NO_CONFIG=0
DRY_RUN=0
FORCE=0
UNINSTALL=0

usage() {
  cat <<'EOF'
OpenCode Ledger (2.x) installer/upgrader

Usage:
  install.sh [options]

Options:
  -y, --yes              Update OpenCode config without prompting
      --no-config        Only install/update the plugin files
      --channel VALUE    Install from stable, main, dev, or a tag such as v0.1.0
      --dry-run          Show planned changes without writing files
      --force            Reinstall even when the installed version matches the target
      --uninstall        Remove Ledger config entries; leaves plugin files and backups in place
  -h, --help             Show this help
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -y|--yes)
      YES=1
      ;;
    --no-config)
      NO_CONFIG=1
      ;;
    --channel)
      if [ "$#" -lt 2 ]; then
        echo "Error: --channel requires a value." >&2
        exit 1
      fi
      CHANNEL="$2"
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --force)
      FORCE=1
      ;;
    --uninstall)
      UNINSTALL=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
  shift
done

case "$CHANNEL" in
  stable|main)
    REF="main"
    ;;
  dev)
    REF="dev"
    ;;
  *)
    REF="$CHANNEL"
    ;;
esac

RAW_BASE="https://raw.githubusercontent.com/$REPO/$REF"
FILES=("package.json" "core.ts" "index.ts" "tui.ts")
timestamp="$(date +%Y%m%d%H%M%S)"

fetch_to_file() {
  url="$1"
  out="$2"

  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$out"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$out" "$url"
  else
    echo "Error: neither curl nor wget was found." >&2
    exit 1
  fi
}

fetch_text() {
  url="$1"

  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO - "$url"
  else
    echo "Error: neither curl nor wget was found." >&2
    exit 1
  fi
}

detect_installed_version() {
  if [ -f "$DEST_DIR/core.ts" ]; then
    version="$(sed -n 's/.*LEDGER_VERSION[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$DEST_DIR/core.ts" | head -1)"
    echo "${version:-unknown}"
    return
  fi

  if [ -f "$LEGACY_DEST_FILE" ]; then
    version="$(sed -n 's/.*LEDGER_VERSION[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$LEGACY_DEST_FILE" | head -1)"
    echo "${version:-1.x-legacy}"
    return
  fi

  echo "not installed"
}

detect_target_version() {
  package_json="$(fetch_text "$RAW_BASE/package.json" 2>/dev/null || true)"
  version="$(printf '%s\n' "$package_json" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
  echo "${version:-unknown}"
}

find_js_runtime() {
  for candidate in \
    "$(command -v node 2>/dev/null || true)" \
    "$(command -v bun 2>/dev/null || true)" \
    "/opt/homebrew/bin/node" \
    "/usr/local/bin/node" \
    "$HOME/.bun/bin/bun"
  do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

run_config_node() {
  action="$1"
  js_runtime="$(find_js_runtime || true)"
  if [ -z "$js_runtime" ]; then
    echo "Error: neither node nor bun was found to update OpenCode config." >&2
    exit 1
  fi

  LEDGER_DEST_DIR="$DEST_DIR" \
  LEDGER_LEGACY_FILE="$LEGACY_DEST_FILE" \
  LEDGER_ACTION="$action" \
  LEDGER_DRY_RUN="$DRY_RUN" \
  "$js_runtime" - <<'NODE'
const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const opencodeDir = path.join(os.homedir(), '.config', 'opencode');
const configFiles = ['opencode.jsonc', 'opencode.json', 'config.jsonc', 'config.json'];
const destDir = process.env.LEDGER_DEST_DIR || path.join(opencodeDir, 'plugins', 'opencode-ledger');
const legacyFile = process.env.LEDGER_LEGACY_FILE || path.join(opencodeDir, 'plugins', 'ledger.ts');
const newItem = pathToFileURL(destDir).href;
const obsoleteItems = new Set([
  './plugins/ledger.ts',
  './plugins/opencode-ledger',
  legacyFile,
  pathToFileURL(legacyFile).href,
  destDir,
  'opencode-ledger',
]);
const action = process.env.LEDGER_ACTION || 'install';
const dryRun = process.env.LEDGER_DRY_RUN === '1';
const backupStamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);

function isLedgerItem(item) {
  if (item === newItem || obsoleteItems.has(item)) return true;
  if (typeof item === 'string') {
    return item.includes('/ledger.ts') || item.endsWith('/opencode-ledger') || item.startsWith('opencode-ledger@');
  }
  if (item && typeof item === 'object' && typeof item.package === 'string') {
    return isLedgerItem(item.package);
  }
  return false;
}

function skipString(text, start) {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] === '"') return i + 1;
    i += 1;
  }
  return text.length;
}

function skipComment(text, start) {
  if (text[start] === '/' && text[start + 1] === '/') {
    const end = text.indexOf('\n', start + 2);
    return end === -1 ? text.length : end + 1;
  }
  if (text[start] === '/' && text[start + 1] === '*') {
    const end = text.indexOf('*/', start + 2);
    return end === -1 ? text.length : end + 2;
  }
  return start;
}

function skipTrivia(text, start) {
  let i = start;
  while (i < text.length) {
    if (/\s/.test(text[i])) {
      i += 1;
      continue;
    }
    const next = skipComment(text, i);
    if (next > i) {
      i = next;
      continue;
    }
    break;
  }
  return i;
}

function findClosingDelimiter(text, openIndex, openChar, closeChar) {
  let depth = 0;
  let i = openIndex;

  while (i < text.length) {
    if (text[i] === '"') {
      i = skipString(text, i);
      continue;
    }
    const afterComment = skipComment(text, i);
    if (afterComment > i) {
      i = afterComment;
      continue;
    }
    if (text[i] === openChar) depth += 1;
    else if (text[i] === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }

  return -1;
}

function findTopLevelProperty(content, name, openChar) {
  const rootOpen = content.indexOf('{');
  if (rootOpen === -1) return null;

  const rootClose = findClosingDelimiter(content, rootOpen, '{', '}');
  if (rootClose === -1) return null;

  let depth = 0;
  let i = rootOpen;
  const closeChar = openChar === '[' ? ']' : '}';

  while (i < rootClose) {
    if (textIsString(content, i)) {
      const end = skipString(content, i);
      const token = content.slice(i + 1, end - 1);
      if (depth === 1 && token === name) {
        const afterColon = skipTrivia(content, end);
        if (content[afterColon] === ':') {
          const openIndex = skipTrivia(content, afterColon + 1);
          if (content[openIndex] === openChar) {
            const closeIndex = findClosingDelimiter(content, openIndex, openChar, closeChar);
            if (closeIndex !== -1) {
              return { propertyIndex: i, openIndex, closeIndex };
            }
          }
        }
      }
      i = end;
      continue;
    }

    const afterComment = skipComment(content, i);
    if (afterComment > i) {
      i = afterComment;
      continue;
    }

    if (content[i] === '{' || content[i] === '[') depth += 1;
    else if (content[i] === '}' || content[i] === ']') depth -= 1;
    i += 1;
  }

  return null;
}

function textIsString(content, index) {
  return content[index] === '"';
}

function splitTopLevelItems(listBody) {
  const items = [];
  let i = 0;
  let depth = 0;
  let start = 0;

  while (i < listBody.length) {
    if (listBody[i] === '"') {
      i = skipString(listBody, i);
      continue;
    }
    const afterComment = skipComment(listBody, i);
    if (afterComment > i) {
      i = afterComment;
      continue;
    }
    if (listBody[i] === '{' || listBody[i] === '[') depth += 1;
    else if (listBody[i] === '}' || listBody[i] === ']') depth -= 1;
    else if (listBody[i] === ',' && depth === 0) {
      items.push(listBody.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }

  items.push(listBody.slice(start));
  return items;
}

function parseEntryValue(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function normalizePluginsList(listBody) {
  const kept = [];
  for (const raw of splitTopLevelItems(listBody)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const parsed = parseEntryValue(trimmed);
    if (isLedgerItem(parsed)) continue;
    kept.push(trimmed);
  }
  kept.push(JSON.stringify(newItem));
  return '\n    ' + kept.join(',\n    ') + '\n  ';
}

function removeLedgerFromList(listBody) {
  const kept = [];
  for (const raw of splitTopLevelItems(listBody)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const parsed = parseEntryValue(trimmed);
    if (isLedgerItem(parsed)) continue;
    kept.push(trimmed);
  }
  return kept.length === 0 ? '' : '\n    ' + kept.join(',\n    ') + '\n  ';
}

function removeTopLevelProperty(content, name, openChar) {
  const prop = findTopLevelProperty(content, name, openChar);
  if (!prop) return content;

  let start = prop.propertyIndex;
  while (start > 0 && (content[start - 1] === ' ' || content[start - 1] === '\t')) start -= 1;

  let end = prop.closeIndex + 1;
  const after = skipTrivia(content, end);
  if (content[after] === ',') {
    end = after + 1;
  } else {
    let prev = start - 1;
    while (prev >= 0 && /\s/.test(content[prev])) prev -= 1;
    if (prev >= 0 && content[prev] === ',') start = prev;
  }

  return content.slice(0, start) + content.slice(end);
}

function removeNestedProperty(content, parentName, childName, childOpenChar) {
  const parent = findTopLevelProperty(content, parentName, '{');
  if (!parent) return content;

  let body = content.slice(parent.openIndex + 1, parent.closeIndex);
  const wrapped = '{' + body + '}';
  const prop = findTopLevelProperty(wrapped, childName, childOpenChar);
  if (!prop) return content;

  let start = prop.propertyIndex - 1;
  while (start > 0 && (body[start - 1] === ' ' || body[start - 1] === '\t')) start -= 1;

  let end = prop.closeIndex;
  const after = skipTrivia(body, end);
  if (body[after] === ',') {
    end = after + 1;
  } else {
    let prev = start - 1;
    while (prev >= 0 && /\s/.test(body[prev])) prev -= 1;
    if (prev >= 0 && body[prev] === ',') start = prev;
  }

  body = body.slice(0, start) + body.slice(end);
  return content.slice(0, parent.openIndex + 1) + body + content.slice(parent.closeIndex);
}

function insertTopLevelProperty(content, key, valueText) {
  const rootOpen = skipTrivia(content, 0);
  if (content[rootOpen] !== '{') return content;
  const rootClose = findClosingDelimiter(content, rootOpen, '{', '}');
  const inner = content.slice(rootOpen + 1, rootClose).trim();
  const suffix = inner.length > 0 ? ',' : '';
  return content.slice(0, rootOpen + 1) + '\n  ' + JSON.stringify(key) + ': ' + valueText + suffix + content.slice(rootOpen + 1);
}

function backupFile(filePath) {
  let backupPath = filePath + '.bak.' + backupStamp;
  let counter = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = filePath + '.bak.' + backupStamp + '.' + counter;
    counter += 1;
  }
  if (!dryRun) fs.copyFileSync(filePath, backupPath);
  console.log((dryRun ? 'Would create backup: ' : 'Created backup: ') + backupPath);
}

function updateConfig(filePath) {
  let content = fs.readFileSync(filePath, 'utf8');
  const original = content;

  // Clean up legacy v1 plugin array entries and v1 command/agent workarounds
  const legacyPluginArray = findTopLevelProperty(content, 'plugin', '[');
  if (legacyPluginArray) {
    const list = content.slice(legacyPluginArray.openIndex + 1, legacyPluginArray.closeIndex);
    const cleaned = removeLedgerFromList(list);
    if (cleaned === '') {
      content = removeTopLevelProperty(content, 'plugin', '[');
    } else {
      content = content.slice(0, legacyPluginArray.openIndex + 1) + cleaned + content.slice(legacyPluginArray.closeIndex);
    }
  }
  content = removeNestedProperty(content, 'command', 'ledger', '{');
  content = removeNestedProperty(content, 'command', 'ledger-json', '{');
  content = removeNestedProperty(content, 'agent', 'ledger-command', '{');

  // Update v2 "plugins" array
  const pluginsArray = findTopLevelProperty(content, 'plugins', '[');
  if (pluginsArray) {
    const list = content.slice(pluginsArray.openIndex + 1, pluginsArray.closeIndex);
    const updatedList = action === 'uninstall' ? removeLedgerFromList(list) : normalizePluginsList(list);
    content = content.slice(0, pluginsArray.openIndex + 1) + updatedList + content.slice(pluginsArray.closeIndex);
  } else if (action !== 'uninstall' && content[skipTrivia(content, 0)] === '{') {
    content = insertTopLevelProperty(content, 'plugins', '[\n    ' + JSON.stringify(newItem) + '\n  ]');
  } else if (action !== 'uninstall') {
    throw new Error('Config file does not look like a JSON object.');
  }

  if (content === original) {
    console.log('No config changes needed in ' + path.basename(filePath));
    return;
  }

  backupFile(filePath);
  if (!dryRun) fs.writeFileSync(filePath, content, 'utf8');

  if (action === 'uninstall') {
    console.log((dryRun ? 'Would remove' : 'Removed') + ' Ledger config entries from ' + path.basename(filePath));
  } else {
    console.log((dryRun ? 'Would enable' : 'Enabled') + ' ledger plugin in ' + path.basename(filePath) + ' as ' + newItem);
  }
}

function createConfig() {
  const filePath = path.join(opencodeDir, 'opencode.json');
  const content = JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    plugins: [newItem],
  }, null, 2) + '\n';

  if (!dryRun) {
    fs.mkdirSync(opencodeDir, { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }

  console.log((dryRun ? 'Would create' : 'Created') + ' opencode.json and enabled ledger plugin as ' + newItem);
}

function verifyConfig(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const content = fs.readFileSync(filePath, 'utf8');
  return content.includes(newItem);
}

if (!dryRun) fs.mkdirSync(opencodeDir, { recursive: true });

const existingConfigs = configFiles
  .map((file) => path.join(opencodeDir, file))
  .filter((filePath) => fs.existsSync(filePath));

if (existingConfigs.length === 0) {
  if (action === 'uninstall') {
    console.log('No OpenCode config files found; nothing to uninstall from config.');
  } else {
    createConfig();
  }
} else {
  const pluginConfigs = existingConfigs.filter((filePath) => {
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      return Boolean(findTopLevelProperty(text, 'plugins', '[') || findTopLevelProperty(text, 'plugin', '['));
    } catch {
      return false;
    }
  });
  const targetConfigs = pluginConfigs.length > 0 ? pluginConfigs : [existingConfigs[0]];

  targetConfigs.forEach((filePath) => {
    try {
      updateConfig(filePath);
      if (action !== 'uninstall' && !dryRun) {
        console.log(verifyConfig(filePath)
          ? 'Verified config: ' + path.basename(filePath)
          : 'Warning: could not verify Ledger entry in ' + path.basename(filePath));
      }
    } catch (err) {
      console.error('Failed to update ' + path.basename(filePath) + ': ' + err.message);
    }
  });
}
NODE
}

echo "============================================="
echo "   OpenCode Ledger (2.x) Installer v$VERSION"
echo "============================================="
echo ""
echo "Channel: $CHANNEL ($REF)"
echo "Plugin directory: $DEST_DIR"

installed_version="$(detect_installed_version)"
echo "Installed version: $installed_version"
if [ "$UNINSTALL" -eq 0 ]; then
  target_version="$(detect_target_version)"
  echo "Target version: $target_version"
else
  target_version="uninstall"
fi
echo ""

if [ "$UNINSTALL" -eq 1 ]; then
  if [ "$NO_CONFIG" -eq 1 ]; then
    echo "--uninstall with --no-config has nothing to do; Ledger plugin files are left in place."
    exit 0
  fi
  run_config_node uninstall
  echo ""
  echo "Uninstall complete. Plugin files and backups were left in place."
  exit 0
fi

if [ "$DRY_RUN" -eq 0 ]; then
  mkdir -p "$PLUGINS_DIR"
fi

if [ "$installed_version" = "$target_version" ] && [ "$target_version" != "unknown" ] && [ "$FORCE" -eq 0 ]; then
  echo "Ledger is already at version $target_version. Use --force to reinstall."
else
  if [ "$DRY_RUN" -eq 1 ]; then
    for file in "${FILES[@]}"; do
      echo "Would download $RAW_BASE/$file"
    done
    if [ -d "$DEST_DIR" ]; then
      echo "Would back up existing plugin directory to $DEST_DIR.bak.$timestamp"
    fi
    echo "Would install plugin files into $DEST_DIR"
  else
    echo "Downloading ledger plugin files into $DEST_DIR..."
    tmp_dir="$(mktemp -d "$PLUGINS_DIR/opencode-ledger.tmp.XXXXXX")"
    trap 'rm -rf "$tmp_dir"' EXIT

    for file in "${FILES[@]}"; do
      fetch_to_file "$RAW_BASE/$file" "$tmp_dir/$file"
    done

    if [ -d "$DEST_DIR" ]; then
      plugin_backup="$DEST_DIR.bak.$timestamp"
      mv "$DEST_DIR" "$plugin_backup"
      echo "Backed up existing plugin directory: $plugin_backup"
    fi

    mv "$tmp_dir" "$DEST_DIR"
    trap - EXIT
    echo "Downloaded/updated ledger plugin successfully."
  fi
fi

if [ "$NO_CONFIG" -eq 1 ]; then
  echo ""
  echo "Skipped config update because --no-config was set."
  echo "Restart OpenCode after updating your config manually if needed."
  exit 0
fi

if [ "$YES" -eq 1 ] || [ "$DRY_RUN" -eq 1 ]; then
  confirm="y"
elif [ -t 2 ]; then
  if [ -t 0 ]; then
    read -p "Do you want to automatically enable/update the ledger plugin in your OpenCode configuration files? (y/n): " confirm
  elif [ -c /dev/tty ] && { true < /dev/tty; } 2>/dev/null; then
    read -p "Do you want to automatically enable/update the ledger plugin in your OpenCode configuration files? (y/n): " confirm < /dev/tty
  else
    read -p "Do you want to automatically enable/update the ledger plugin in your OpenCode configuration files? (y/n): " confirm
  fi
else
  read -p "Do you want to automatically enable/update the ledger plugin in your OpenCode configuration files? (y/n): " confirm
fi

if [[ "$confirm" =~ ^[Yy]$ ]]; then
  echo ""
  echo "Configuring OpenCode..."
  run_config_node install
  echo ""
  echo "Setup/upgrade complete. Restart OpenCode to use the latest ledger."
else
  echo ""
  echo "Skipped auto-configuration."
  echo "To enable the plugin manually, add $DEST_DIR to the \"plugins\" array in opencode.json."
  echo "Restart OpenCode once configured."
fi
