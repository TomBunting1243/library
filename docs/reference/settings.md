# Library settings

Open **Settings → Library** in Obsidian to choose collections, configure catalog access and change how Library displays and creates notes.

Most switches and menus save as you change them. Library stores vault preferences in the plugin’s `data.json`, normally at `.obsidian/plugins/jack-library/data.json`. Those choices can travel with synced plugin settings. Library keeps the appearance, motion and key choices for this vault on this device.

If the panel fails to load, close and reopen Settings. If the message says this version of Obsidian can’t load Library settings, update Obsidian.

A switch may be unavailable briefly during a save. If Library reports a save error, check the value after it reloads settings. If it couldn’t confirm the change, reload Library and check again. A warning about automatic headers appears beside **Automatic headers and widgets**.

## Collections

![Collections with Media folders, Wishlist for books and games, Collection section commands and Checkup](../images/settings-general.png)

Select **Choose folders…** beside **Media folders** to review the four collection folders. **Save folders** applies the choices. Creating a folder takes effect immediately. Canceling leaves the folder in your vault. See [folder selection, preview and reconnect](../setup/folders.md).

**Wishlist for books and games** starts off. Turn it on to offer **Wishlist** between **Backlog** and **Index** for both collections. Use **Wishlist** for a book to borrow or a game to buy, **Backlog** for titles you have available and **Queue** for what comes next. Turning the switch off preserves existing Wishlist entries. To put a title back on Wishlist after moving it out, enable the switch again. [View Collections with Wishlist enabled](../images/wishlist-collections.png).

Select **Open** beside **Checkup** to [review duplicates and missing details](../help/checkup.md). Opening Checkup leaves notes unchanged.

### Collection section commands

![Collection section commands switched off in Library settings](../images/settings-section-commands.png)

**Collection section commands** is off by default. Turn it on to add [section shortcuts](commands.md#collection-sections) to the command palette and **Settings → Hotkeys**. For example, **Library: Games: Playlists** opens the Playlists section on the Games page. Some shortcuts appear in the palette only when the page contains the corresponding heading.

Changes take effect immediately. The five **Open** commands, **Library: Search**, [Jump to section](#jump-to-section) within a note and [links to collection sections](links.md#collection-section-keys) work with the switch off.

## Metadata services

**Where keys are kept** reports the storage Obsidian provides on this device. Select **Link…** beside a service and choose a secret. Library saves its ID on this device. The link takes effect immediately. Follow [Connect metadata services](../setup/services.md) for account setup and accepted key formats.

| Row | Used for |
| --- | --- |
| **TMDB API key** | Use the v3 API key for Movies and TV. Linking a key leaves daily checks off unless you enable them. |
| **Check for new TV episodes** | Off by default. Requires a usable TMDB key and a TV collection. Sends show IDs to TMDB daily, including queued and finished shows. Failed checks retry hourly. Turn it off to stop future checks. [See which shows qualify](../setup/privacy.md#requests-that-can-run-automatically). |
| **IGDB client ID** | Identifies the Twitch application for game metadata. Requires the matching secret. |
| **IGDB client secret** | Authenticates the same application for IGDB. Both fields are needed. |
| **Open Library** | Open Library receives book searches and requests for details and covers. No key needed. |
| **Wikipedia** | Library looks up articles by title on English Wikipedia and by ID on Wikidata. No key needed. |
| **Download posters for new titles** | Off by default: a catalog title links to its online poster or cover. Turn it on to save a supported image in the `Artwork` folder beside each new title note. If the download fails, the note keeps the online link. Existing notes and image files stay unchanged. See [automatic poster downloads](../import/artwork.md#download-posters-for-new-titles). |
| **Metadata cache** | Sets how long this device reuses results from TMDB, IGDB and Open Library. Drag the slider from 1 to 72 hours in one-hour steps. The default is 24 hours. A lookup after expiry can request fresh data. Moving the slider doesn’t update notes. |

![Check for new TV episodes in Metadata services](../images/settings-tv.png)

![Metadata cache with its current duration in hours](../images/settings-cache.png)

| Status | What it means |
| --- | --- |
| **Using a saved key on this device** | Library found an existing key. You can use it without linking it again. |
| **not set** | No key is available for this row. Choose **Link…** to select one. |
| **in keychain** | Obsidian keeps this key in the encrypted keychain. |
| **in memory only** | Encryption is unavailable. Check the key again after restarting Obsidian. |
| **set** | Obsidian supplied a value without reporting the storage method. |

Try a catalog search to check whether the service accepts the key.

**Unlink** appears for a saved selection or an available key. It stops Library from using the key on this device and leaves it in Obsidian. To reconnect, choose **Link…** and select the saved secret. Configure each device separately. If Library can’t check or confirm a selection, reopen Settings. If Obsidian can’t manage API keys, update Obsidian to make the pickers available. You can still turn off daily checks, change the cache duration and use the services that need no key.

## Notes and logging

![Note templates, Markdown only for new media notes and Default finish date](../images/settings-notes.png)

| Setting | Effect |
| --- | --- |
| **Note templates** | **Arrange…** opens the [template editor](../customize/templates.md). Set the section order and writing for new notes. To change existing files, [choose notes and review the changes](../customize/templates.md#choose-existing-notes) before applying them. |
| **Markdown only for new media notes** | Off by default. Turn it on to create notes with properties and ordinary Markdown without Library or Bases blocks. Existing notes and indexes stay unchanged. Use [Media pages](#media-pages) to change how notes look. |
| **Write letter grade in Markdown** | On by default. Writes your personal letter grade under **Grade** in the body of a Markdown-only title note as well as in its `Rating` property. Turn it off for property-only grades. The switch itself does not change any notes. [See an example](properties.md#letter-grades-in-markdown). |
| **Default finish date** | **Today** (default) or **Release date** prefills the date when adding a finished title or recording a first finish. Edit it before saving. Existing history stays intact. |

**Release date** needs a complete, valid day such as `2020-05-14`. A year alone, a missing or future date, or a release earlier than the permitted start date uses today. A movie rewatch also starts with today.

## Appearance

| Setting | Default | Effect |
| --- | --- | --- |
| **Folio appearance** | **Obsidian** unless already set | **Obsidian** follows your theme. **Apple** groups related controls. Folio and Library share this choice in this vault on this device. |
| **No animations** | Off | Turn it on to skip movement and fades in Library. With the switch off, the system’s reduced motion preference still applies. |

If appearance or motion reports **Applied for this session**, select **Try again** to save the preference on this device.

## Media pages

![Plain view, automatic headers and widgets, titles and interactive blocks](../images/settings-speed.png)

| Setting | Default | Effect |
| --- | --- | --- |
| **Plain view for media notes** | Off | Hides headers, widgets and header links on recognized media notes in Reading view and Live Preview. Embedded Library blocks on those notes appear as text. The choices below remain saved. |
| **Automatic headers and widgets** | On | Adds a header and controls to supported notes. Turn it off to hide those controls while keeping embedded Library views available. |
| **Always show titles in headers** | On | Shows the title beside the cover even when Obsidian shows the filename. Turn it off to use the inline title when available. This choice applies when headers are visible. |
| **Interactive Library blocks** | On | Renders embedded Library views, including Home and collection pages. Turn it off to show their code. |

These controls leave your files unchanged. For examples, see [appearance and media pages](../customize/appearance.md#hide-controls-or-save-markdown-only).

## Header links

Expand **Header links** to change which links and actions appear on titles. Your choices apply when headers are visible.

**Link style** applies to external links across all four collections. Choose **Text** (default) or **Icons**. **Quick note** always keeps its label and opens the Quick note editor for that title.

![Header link switches for Books with Text selected](../images/settings-books-links.png)

**Show links for** selects which group of switches to edit. It opens on **Movies** initially. Switching groups leaves the previous choices in place. An enabled site appears when Library has a link for that title. Selecting the link opens the external site. Turning it off keeps the saved properties.

| Collection | On by default | Off by default |
| --- | --- | --- |
| **Movies** | **Quick note**, **TMDB**, **Letterboxd**, **IMDb**, **Wikipedia**, **Rotten Tomatoes** | **Metacritic** |
| **TV** | **Quick note**, **TMDB**, **IMDb**, **Wikipedia**, **Rotten Tomatoes** | **Metacritic** |
| **Books** | **Quick note**, **Open Library**, **Goodreads**, **Wikipedia** | None |
| **Games** | **Quick note**, **Metacritic**, **IGDB**, **Wikipedia** | None |

For example, turning off **Wikipedia** under **TV** leaves the movie, book and game links alone. The header switches don’t change catalog access.

## Jump to section

Expand **Jump to section**. Use **Page type** to select a shortcut list. In Reading view, open the list-tree icon **Jump to section** or run **Library: Jump to section**. Changing this list leaves headings and their order in the file intact.

![Movie menu preview with shortcut grips, arrows, switches and Reset order](../images/settings-shortcut-list.png)

| Page type | Initial order, all enabled |
| --- | --- |
| **Movie** | Quick note · Notes · Review · Details · Connections · Box office · Credits · Readwise · Supporting material |
| **TV show** | Quick note · Series review · Seasons · Connections · Credits · Readwise · Supporting material |
| **Season** | Quick note · Season review · Episodes · Readwise · Supporting material |
| **Episode** | Review · Summary (when visible) · Credits · Readwise |
| **Book** | Quick note · Notes · Details · Connections · Readwise · Highlights · Supporting material |
| **Game** | Quick note · Notes · Playthroughs · Review · Details · Screenshots · Connections · Credits · Readwise · Supporting material |

- **Menu preview** lists enabled shortcuts for the selected type. Turn off a row to hide its shortcut. With all switches off the preview reads **No section shortcuts selected.**
- Use the up or down chevron to move a row one position. The first row can’t move up and the last can’t move down. On desktop you can also drag rows by the grip.
- **Reset order** restores the default order for the selected type. Shortcuts you switched off stay off.

The live menu uses visible, uniquely named level-two headings such as `## Review`. Matching ignores capitalization. A duplicate heading at another level can prevent a match. **Readwise** also recognizes `## Marginalia`. Empty sections generally disappear, though Library can include generated sections and reviews with recorded details. The page header and episode navigation never have shortcuts.

If you see **No matching section headings in this note.**, compare the headings with the selected list. **Choose section shortcuts in Library settings.** means all shortcuts for that type are off.

## About

**Version** shows the running version and build, with the installation date when available. If the installed version differs from the running version, restart Obsidian to load it.

**Credits** links to TMDB, Open Library and IGDB and displays the TMDB attribution. These links open the providers’ websites.

[Customize appearance](../customize/appearance.md) · [Explore note controls](../notes/controls.md) · [Troubleshoot Library](../help/troubleshooting.md)
