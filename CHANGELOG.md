# Release notes

## 1.0.0 · Public Beta 1

Requires Obsidian 1.11.4 or later. Check **Settings → Library → About → Version** for `build 78ceb678`. If you installed an earlier copy of 1.0.0, [reinstall Public Beta 1](docs/setup/install.md#reinstall-public-beta-1).

### Fixes for existing libraries

- Queue and ranking controls now recognize the standard collection folders without requiring a saved folder selection. After a confirmed save, transiently missing metadata no longer causes Library to undo its own order change.
- Movie and Book completion timelines, Connections, and the existing-Movie theater picker recognize standard folders. Open theater pages refresh after relevant movie changes. Explicitly unassigned collections remain unassigned.

### Grades in Markdown-only notes

- Graded titles now show your personal letter grade in the note body as well as the `Rating` property. For property-only grades, turn off [**Write letter grade in Markdown**](docs/reference/settings.md#notes-and-logging). Changing the setting does not rewrite existing notes.

### Collection Search

- Search buttons on Movie, TV, Book and Game indexes now open the full search interface scoped to that collection, even without an embedded Search block. Existing section links still work.

### Adding and finishing titles

- On a phone, [Add media](docs/import/add.md#select-and-preview) keeps the destination and action side by side. Tap the selected title to preview it. Movie **Details…** shows credits, a synopsis and source links above **Quick note** and **Playlists**.
- On a phone, open **…** for list and poster views, sorting and saved searches. After a save, the controls collapse and **Open** and **Undo** remain available in the confirmation.
- [Add movie → Watched](docs/import/add.md#add-movie) uses the same date picker as **Log watch** on a movie note. Move a day or a week in either direction, enter a date or use a shortcut. The grade menu now includes D+ and D−.
- [Add TV → Finished](docs/import/add.md#add-tv) uses the show’s finish form. Choose a grade and a date for each show. You can still enter a phrase such as `two weeks ago`.
- On narrow screens the four date arrows stay together, with the date above them when space is tight. If a cover fails to load in a finish form, a media icon takes its place.
- **On release** is available for eligible first finishes on TV, book and game notes. It requires an exact date that fits the title’s history. Switching from a game session to finishing a playthrough keeps the displayed date in sync with the date that will be saved.
- [Folio appearance](docs/customize/appearance.md) defaults to **Obsidian** when no choice has been saved. Existing selections, including **Apple**, are preserved.

### Collections and notes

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
- **No animations** reduces Library’s motion independently of your device preference.

### Install or update

Use the three release assets together. [Installation and recovery](docs/setup/install.md) explains where to place them.

The plugin ID is `jack-library`. Back up the vault before updating and keep `data.json` in place so your settings carry over. Obsidian keeps hotkeys for commands with the same IDs. Use one installation and one updater per vault. If you assigned hotkeys to collection sections, turn on **Collection section commands** to use them. The switch defaults to off.

Earlier Google Books IDs, URLs and cover references remain in your notes. Library uses Open Library for new book requests. A previously linked Google Books key stays unused.

The visual arranger controls sections. Placing individual properties in prose with template expressions is outside this release.
