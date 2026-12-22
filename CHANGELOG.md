# Release notes

## 1.0.0

First public GitHub release of Library for Obsidian. Requires Obsidian 1.11.4 or later.

- [Set up collections](docs/setup/folders.md) when you first enable Library. Create one to four standard folders together or use existing folders. Choose Markdown only, link optional services or create selected pages in one step. Run **Library: Set up collections** to return.
- Search movie, TV, book and game catalogs. Review a match, choose the destination and save a Markdown note. Preview metadata updates before writing.
- Look up books on Open Library without a key. Enter your copy’s ISBN to check its page count, publisher and publication date. [Match a specific edition](docs/import/updates.md#find-an-edition-by-isbn) from an existing work.
- Use [Markdown and Properties](docs/reference/properties.md) on their own or add [Base views](docs/bases/bases.md) and [interactive notes](docs/notes/controls.md).
- [Arrange sections](docs/customize/templates.md) for new notes. Select existing files to preview layout changes and skip conflicts. Routine updates keep a hand-arranged order.
- Log activity, add reviews and update a title from [commands](docs/reference/commands.md), including when the page header is hidden.
- Record a [movie viewing](docs/notes/movies.md) with an optional service, format or linked theater. Reuse recent names on this device.
- New [collection indexes](docs/library/collections.md) keep one Queue section. TV, Books and Games show active titles above it. Existing layouts keep their saved sections.
- Turn on **Wishlist for books and games** under **Collections** to separate titles you want to get from your backlog. The switch starts off. Turning it off keeps existing entries.
- Turn on **Check for new TV episodes** to check TMDB daily. The switch starts off, including when a TMDB key is linked.
- Open Library home, Movies, TV, Books and Games from the command palette. Enable [Collection section commands](docs/reference/settings.md#collection-section-commands) in **Settings → Library** for 44 additional shortcuts, including **Games: Playlists** and **Movies: Search**.
- Choose the Apple or Obsidian appearance. **No animations** reduces Library’s motion independently of your device preference.

### Install or switch from a private build

Use the three release assets together. [Installation and recovery](docs/setup/install.md) explains where to place them.

The plugin ID remains `jack-library` so existing settings and hotkeys can carry over. Private version 1.0.2 has a higher number. Back up the vault and settings, stop updates from the old repository and switch manually. Keep `data.json` in place. Use one installation per vault. If you assigned hotkeys to collection sections, turn on **Collection section commands** to use them. The switch defaults to off.

Earlier Google Books IDs, URLs and cover references remain in your notes. Library uses Open Library for new book requests. A previously linked Google Books key stays unused.

The visual arranger controls sections. Placing individual properties in prose with template expressions is outside this release.
