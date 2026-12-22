# Build and test Library

Library is an Obsidian plugin written in TypeScript. The [user guide](docs/README.md) covers installation and note formats.

## Build from a checkout

Use the Node.js version in [plugin/.nvmrc](plugin/.nvmrc) and npm. Run the following commands from the repository root. Tests use synthetic notes and mocked services. You do not need a vault or API keys.

```sh
cd plugin
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

The production build writes `main.js`, `manifest.json` and `styles.css` to `plugin/dist/`. Keep those three files together. The manifest in `dist` records hashes for the script and stylesheet. Copying a source manifest into a built installation breaks that check.

For local UI development, `npm run dev` watches the JavaScript and TypeScript dependency graph. Restart it after CSS changes. Run `npm run build` to regenerate the build ID and matching manifest before installation checks in a disposable vault. Include a populated title and a copy of a note with personal writing. Reopen the vault and compare the saved Markdown after editing, cancelling and undoing.

## Where to work

- `plugin/src/` contains the entry point, settings, note writers, commands, views, the shared interface kit and styles.
- `plugin/vendor/` contains bundled code for older note formats and the Add interface. Users need no vault scripts.
- `plugin/tests/` covers note preservation, conflicts, Undo, media tracking and interface behavior. `tools/` checks the source and three release files.
- `docs/` contains the public Markdown guide, screenshots and sample vault.

When changing a writer, include a test that verifies both the intended edit and the text that must remain unchanged. Include a competing edit and show that a refused operation leaves the newer writing alone. For visual changes, include the affected control in both appearance settings and describe the window size and input used.

## Preview and publish the manual

Edit the Markdown files in [docs](docs/README.md). The Reference table on the first page sets the order and groups in the site navigation. Keep links and image paths relative. The generator checks links and headings, creates a local search index and copies the screenshots and sample ZIP into `_site/`.

From the repository root, run these commands with the same Node.js version as the plugin.

```sh
npm ci --prefix tools/manual --ignore-scripts --no-audit --no-fund
node tools/manual/build.mjs
```

Open `_site/index.html` in a browser. Check the changed pages, their screenshots and search results at wide and narrow widths. Commit the source files in `docs/` and any generator changes in `tools/manual/`. The generated site stays out of Git.

The check workflow builds the guide on pull requests. To enable publication in a public repository, open **Settings → Pages** and choose **GitHub Actions** as the source. After merging to `main`, open **Actions → Publish the manual → Run workflow** and select `main`. The [publishing workflow](.github/workflows/pages.yml) deploys only the generated site. Review the address reported by the deployment before linking it from the README.

## Compare a tagged release

For the release comparison use Python 3 with system zlib, in addition to Node. The environment variable below selects the system compressor. Node distributions can compress the same input differently. The settings below match the release check on Linux and macOS.

```sh
cd plugin
TZ=America/Los_Angeles LIBRARY_SYSTEM_ZLIB=1 npm run build
node ../tools/standard-trio-compat.cjs --tag 1.0.0
cd dist
shasum -a 256 -c ../../release/1.0.0.sha256
```

A checksum mismatch means the files differ. Compare the source revision, dependency lock, line endings, Node version and compressor before installing. The checksums describe the reviewed files. Obtain them from a trusted copy of the tag.

For a new release, match the version in both manifests, the package and its lockfile. Build in a clean checkout, verify the installed package, then record the reviewed checksums. Use the exact version as the tag, without a leading `v`. Include the version in the GitHub release title and mark beta releases as pre-releases. The [check workflow](.github/workflows/check.yml) has read-only access. The maintainer attaches the three verified files to the release.
