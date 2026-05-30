#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  console.log(`Usage:
  ./publish_all.sh [options]

Options:
  --config <path>      Config JSON. Default: app-store.config.json
  --repo <owner/repo>  Override GitHub repo from config
  --input-dir <path>   Override APK drop folder from config
  --dry-run            Extract metadata/icons without uploading
  --keep               Keep APKs in input folder after successful publish
  --help               Show this help
`);
}

function parseArgs(argv) {
  const args = {
    config: path.join(rootDir, "app-store.config.json"),
    dryRun: false,
    keep: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--keep") {
      args.keep = true;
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

function readConfig(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`Config not found: ${file}`);
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function resolveFromRoot(value, fallback) {
  const selected = value || fallback;
  return path.isAbsolute(selected) ? selected : path.join(rootDir, selected);
}

function runPublish(apk, options) {
  const args = [
    "scripts/publish-app.mjs",
    "--apk",
    apk,
    "--repo",
    options.repo,
    "--metadata",
    options.metadata,
    "--type",
    String(options.type || 1),
    "--security-type",
    String(options.securityType || 1)
  ];

  if (options.dryRun) {
    args.push("--dry-run");
  }
  if (options.draft) {
    args.push("--draft");
  }
  if (options.prerelease) {
    args.push("--prerelease");
  }

  const result = spawnSync("node", args, {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });

  if (result.stdout.trim()) {
    console.log(result.stdout.trim());
  }
  if (result.stderr.trim()) {
    console.error(result.stderr.trim());
  }
  if (result.status !== 0) {
    throw new Error(`Failed publishing ${apk}`);
  }
}

function archiveInput(apk) {
  const doneDir = path.join(path.dirname(apk), "_published");
  fs.mkdirSync(doneDir, { recursive: true });
  const target = path.join(doneDir, path.basename(apk));
  fs.renameSync(apk, target);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }

  const configFile = path.resolve(args.config);
  const config = readConfig(configFile);
  const inputDir = resolveFromRoot(args.inputDir || config.inputDir, "incoming");
  const metadata = resolveFromRoot(config.metadata, "app-store.json");
  const repo = args.repo || config.repo || process.env.GITHUB_REPO;

  if (!repo) {
    throw new Error("GitHub repo missing. Set repo in app-store.config.json or pass --repo owner/repo.");
  }
  if (!fs.existsSync(inputDir)) {
    fs.mkdirSync(inputDir, { recursive: true });
  }

  const apks = fs
    .readdirSync(inputDir)
    .filter((name) => name.toLowerCase().endsWith(".apk"))
    .sort()
    .map((name) => path.join(inputDir, name));

  if (!apks.length) {
    console.log(`No APKs found in ${inputDir}`);
    return;
  }

  for (const apk of apks) {
    console.log(`Publishing ${path.basename(apk)}`);
    runPublish(apk, {
      repo,
      metadata,
      type: config.type,
      securityType: config.securityType,
      draft: Boolean(config.draft),
      prerelease: Boolean(config.prerelease),
      dryRun: args.dryRun
    });
    if (!args.dryRun && !args.keep) {
      archiveInput(apk);
    }
  }

  console.log(`Done. Processed ${apks.length} APK(s).`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
