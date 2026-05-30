# Bilang App Store Publisher

Publishes APKs and their launcher icons to GitHub Releases, then writes the app metadata your Bilang dashboard can use.

The server should store only public URLs. APK files and icons stay on GitHub release assets.

## Requirements

- `node` 18+
- `gh` authenticated with access to the target repo
- Android `aapt`
- `unzip`

Check auth:

```bash
gh auth status
```

## One-Command Folder Workflow

Put APKs here:

```text
incoming/
```

Then run:

```bash
./publish_all.sh
```

That command processes every `*.apk` in `incoming/`, extracts the icon, uploads APK and icon to GitHub Releases, updates `app-store.json`, then moves the processed APK to `incoming/_published/`.

For a safe test without uploading:

```bash
./publish_all.sh --dry-run
```

Default settings live in:

```text
app-store.config.json
```

Change `repo` there to your real GitHub asset repo, for example:

```json
{
  "repo": "bilang-dz/app-store-assets"
}
```

Keep APKs in `incoming/` after publishing:

```bash
./publish_all.sh --keep
```

## Publish One APK Manually

```bash
npm run publish:app -- \
  --apk /path/to/app.apk \
  --repo bilang-dz/app-store-assets \
  --simple-desc "Short text shown in the store" \
  --desc "Long detail-page description"
```

Dry run without uploading:

```bash
npm run inspect:app -- --apk /path/to/app.apk --repo bilang-dz/app-store-assets
```

The script will:

1. Read package name, version, app label, and launcher icon with `aapt`.
2. Extract the best launcher icon from the APK.
3. Copy the APK and icon into `dist/`.
4. Create or update a GitHub Release.
5. Upload the APK and icon as release assets.
6. Update `app-store.json` with `downloadUrl`, `iconUrl`, size, sha256, and version metadata.

## URL Shape

Release asset URLs look like:

```text
https://github.com/<owner>/<repo>/releases/download/<tag>/<asset>
```

Use these URLs in the dashboard app table. No file upload to the Bilang server is needed.

## Recommended Release Policy

Use one release tag per APK version:

```text
<packageName>-v<versionName>-<versionCode>
```

This makes rollback and fraud investigations simpler because the dashboard row points at immutable versioned assets.
