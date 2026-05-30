#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  console.log(`Usage:
  node scripts/publish-app.mjs --apk app.apk --repo owner/repo [options]

Options:
  --apk <path>             APK to publish
  --repo <owner/repo>      GitHub repo used for release assets
  --tag <tag>              Release tag. Default: <package>-v<versionName>-<versionCode>
  --name <name>            Override app name from APK label
  --simple-desc <text>     Store card text
  --desc <text>            Detail page description
  --keywords <csv>         Search keywords
  --sort-order <number>    Dashboard ordering value
  --type <number>          App type. Default: 1
  --security-type <number> Security type. Default: 1
  --metadata <path>        Metadata JSON file. Default: app-store.json
  --draft                  Create release as draft
  --prerelease             Mark release as prerelease
  --dry-run                Extract and print metadata without uploading
  --help                   Show this help
`);
}

function parseArgs(argv) {
  const args = {
    metadata: path.join(rootDir, "app-store.json"),
    type: "1",
    securityType: "1",
    dryRun: false,
    draft: false,
    prerelease: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--draft") {
      args.draft = true;
    } else if (arg === "--prerelease") {
      args.prerelease = true;
    } else if (arg.startsWith("--")) {
      const key = arg.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for ${arg}`);
      }
      args[key] = value;
      i += 1;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return args;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || rootDir,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit"
  });

  if (result.status !== 0) {
    const details = options.capture ? `${result.stdout || ""}${result.stderr || ""}`.trim() : "";
    throw new Error(`${command} ${args.join(" ")} failed${details ? `:\n${details}` : ""}`);
  }

  return options.capture ? result.stdout : "";
}

function parseBadging(output) {
  const get = (regex) => output.match(regex)?.[1] || "";
  const meta = {
    packageName: get(/^package: name='([^']+)'/m),
    versionCode: get(/^package:.* versionCode='([^']+)'/m),
    versionName: get(/^package:.* versionName='([^']+)'/m),
    appName: get(/^application-label(?:-[^:]+)?:'([^']+)'/m),
    icons: []
  };

  for (const match of output.matchAll(/^application-icon(?:-([0-9]+))?:'([^']+)'/gm)) {
    meta.icons.push({
      density: match[1] ? Number(match[1]) : 0,
      path: match[2]
    });
  }

  if (!meta.packageName) {
    throw new Error("Could not parse package name from aapt badging output");
  }

  return meta;
}

function selectIcon(icons) {
  if (!icons.length) {
    return null;
  }
  return icons
    .slice()
    .sort((a, b) => b.density - a.density)[0];
}

function safeName(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
}

function sha256(file) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(file));
  return hash.digest("hex");
}

function ensureJson(file) {
  if (!fs.existsSync(file)) {
    return { apps: [] };
  }

  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(parsed.apps)) {
    parsed.apps = [];
  }
  return parsed;
}

function upsertApp(metadataFile, row) {
  const data = ensureJson(metadataFile);
  const index = data.apps.findIndex((app) => app.packageName === row.packageName);
  if (index >= 0) {
    data.apps[index] = { ...data.apps[index], ...row };
  } else {
    data.apps.push(row);
  }
  data.apps.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.appName.localeCompare(b.appName));
  fs.writeFileSync(metadataFile, `${JSON.stringify(data, null, 2)}\n`);
}

function findExistingApp(metadataFile, packageName) {
  const data = ensureJson(metadataFile);
  return data.apps.find((app) => app.packageName === packageName) || {};
}

function releaseExists(repo, tag) {
  const result = spawnSync("gh", ["release", "view", tag, "--repo", repo], {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
  return result.status === 0;
}

function createRelease(repo, tag, title, notesFile, args) {
  if (releaseExists(repo, tag)) {
    return;
  }

  const ghArgs = ["release", "create", tag, "--repo", repo, "--title", title, "--notes-file", notesFile];
  if (args.draft) {
    ghArgs.push("--draft");
  }
  if (args.prerelease) {
    ghArgs.push("--prerelease");
  }
  run("gh", ghArgs);
}

function assetUrl(repo, tag, asset) {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }
  if (!args.apk) {
    throw new Error("--apk is required");
  }
  if (!args.repo) {
    throw new Error("--repo owner/repo is required");
  }

  const apkPath = path.resolve(args.apk);
  if (!fs.existsSync(apkPath)) {
    throw new Error(`APK not found: ${apkPath}`);
  }

  const badging = run("aapt", ["dump", "badging", apkPath], { capture: true });
  const apkMeta = parseBadging(badging);
  const appName = args.name || apkMeta.appName || apkMeta.packageName;
  const versionCode = apkMeta.versionCode || "0";
  const versionName = apkMeta.versionName || "0";
  const tag = args.tag || `${apkMeta.packageName}-v${safeName(versionName)}-${safeName(versionCode)}`;
  const outDir = path.join(rootDir, "dist", apkMeta.packageName, tag);
  fs.mkdirSync(outDir, { recursive: true });

  const apkAsset = `${safeName(apkMeta.packageName)}-${safeName(versionName)}-${safeName(versionCode)}.apk`;
  const apkOut = path.join(outDir, apkAsset);
  fs.copyFileSync(apkPath, apkOut);

  const icon = selectIcon(apkMeta.icons);
  let iconAsset = "";
  let iconOut = "";
  if (icon) {
    const ext = path.extname(icon.path) || ".png";
    iconAsset = `${safeName(apkMeta.packageName)}-icon${ext}`;
    iconOut = path.join(outDir, iconAsset);
    const iconBytes = spawnSync("unzip", ["-p", apkPath, icon.path], { encoding: "buffer" });
    if (iconBytes.status !== 0) {
      throw new Error(`Could not extract icon ${icon.path}`);
    }
    fs.writeFileSync(iconOut, iconBytes.stdout);
  }

  const notesFile = path.join(outDir, "release-notes.md");
  fs.writeFileSync(
    notesFile,
    `# ${appName} ${versionName}

- Package: ${apkMeta.packageName}
- Version code: ${versionCode}
- APK SHA256: ${sha256(apkOut)}
`
  );

  const metadataFile = path.resolve(args.metadata);
  const existing = findExistingApp(metadataFile, apkMeta.packageName);
  const row = {
    packageName: apkMeta.packageName,
    appName,
    simpleDesc: args.simpleDesc ?? existing.simpleDesc ?? "",
    desc: args.desc ?? args.simpleDesc ?? existing.desc ?? "",
    keywords: args.keywords ?? existing.keywords ?? "",
    versionName,
    versionCode: Number(versionCode) || versionCode,
    size: fs.statSync(apkOut).size,
    downloadUrl: assetUrl(args.repo, tag, apkAsset),
    iconUrl: iconAsset ? assetUrl(args.repo, tag, iconAsset) : "",
    sha256: sha256(apkOut),
    releaseTag: tag,
    securityType: Number(args.securityType) || existing.securityType || 1,
    type: Number(args.type) || existing.type || 1,
    enabled: existing.enabled ?? true,
    sortOrder: Number(args.sortOrder) || existing.sortOrder || 0,
    updatedAt: new Date().toISOString()
  };

  if (!args.dryRun) {
    createRelease(args.repo, tag, `${appName} ${versionName}`, notesFile, args);
    const uploadArgs = ["release", "upload", tag, apkOut, "--repo", args.repo, "--clobber"];
    if (iconOut) {
      uploadArgs.splice(4, 0, iconOut);
    }
    run("gh", uploadArgs);
    upsertApp(metadataFile, row);
  }

  console.log(JSON.stringify(row, null, 2));
  if (icon && path.extname(icon.path).toLowerCase() === ".xml") {
    console.warn("Warning: selected launcher icon is XML. The stock store may need a PNG URL for rendering.");
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
