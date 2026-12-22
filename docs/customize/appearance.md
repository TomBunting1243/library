# Folio appearance

Open **Settings → Library → Appearance** to choose the layout and reduce motion. Use **Media pages**, **Header links** and **Jump to section** below it to customize title notes and the Reading view menu.

![Folio appearance set to Apple with No animations turned on](../images/appearance-motion.png)

**Folio appearance** and **No animations** apply to this vault on this device. Both take effect immediately. If a message says the choice applies only for this session, use **Try again** to save it locally. Library stores the other choices on this page in the vault’s plugin settings.

| Setting | Default | Effect |
| --- | --- | --- |
| **Folio appearance** | **Obsidian** | **Obsidian** follows your theme. **Apple** groups related settings. Folio shares this choice if installed. |
| **No animations** | Off | Skips animations and fades in Library. With the switch off, Library still respects the system’s reduced motion setting. |

## Hide controls or save Markdown only

Open **Settings → Library → Media pages** to change what you see in Reading view and Live Preview. These switches leave your files unchanged.

| Setting | Default | Scope |
| --- | --- | --- |
| **Plain view for media notes** | Off | Hides headers, widgets and header links on recognized media notes. Embedded Library blocks on those notes appear as text. Turn plain view off to see your saved choices again. |
| **Automatic headers and widgets** | On | Adds the header and controls to supported notes. Turn this off to hide them while keeping embedded Library views available. |
| **Always show titles in headers** | On | Shows the title beside the cover even when Obsidian displays the filename above it. Turn it off to use Obsidian’s inline title when available. This applies when headers are visible. |
| **Interactive Library blocks** | On | Shows embedded Library views, including Home and collection pages. Turn it off to display the code in the file. |

Under **Settings → Library → Notes and logging**, **Markdown only for new media notes** starts off. Turn it on to create titles with properties and ordinary Markdown, without Library or Bases blocks. Existing files and indexes stay as they are. [Applying a template to existing notes](templates.md#choose-existing-notes) is a separate edit that can add blocks.

A personal letter grade can appear in the body even when the header is hidden. To show it only in properties, turn off [**Write letter grade in Markdown**](../reference/settings.md#notes-and-logging).

For example, turn on **Markdown only for new media notes**, leave **Plain view for media notes** off and keep **Automatic headers and widgets** on. Library still draws a header when you open a new movie note. Turn on plain view to hide the controls on that note while keeping [collection indexes](templates.md#index-pages) interactive.

## Header links

![Text link style and individual switches for Movies, with Metacritic turned off](../images/appearance-links.png)

Expand **Header links** in **Settings → Library**. **Link style** applies to all four collections. Choose **Text** (default) for site names or **Icons** for compact marks. **Quick note** keeps its text label. **Show links for** starts with **Movies**. Choose another collection to edit its switches independently.

| Show links for | On by default | Off by default |
| --- | --- | --- |
| **Movies** | Quick note, TMDB, Letterboxd, IMDb, Wikipedia, Rotten Tomatoes | Metacritic |
| **TV** | Quick note, TMDB, IMDb, Wikipedia, Rotten Tomatoes | Metacritic |
| **Books** | Quick note, Open Library, Goodreads, Wikipedia | None |
| **Games** | Quick note, Metacritic, IGDB, Wikipedia | None |

The switches allow links when Library has enough information to build them. Library builds destinations locally. Opening an external link sends the address or search terms to that site.

| Switch | Destination |
| --- | --- |
| **Quick note** | Opens the local editor. Turning this off hides the button and leaves the text and **Library: Quick note…** command available on eligible notes. |
| **TMDB** | Movie or show page by numeric TMDB ID. Seasons and episodes need the show and positive season and episode numbers as applicable. |
| **Letterboxd** | Movie page via its TMDB ID. |
| **IMDb** | The note’s own IMDb title ID, such as `tt0123456`. |
| **Wikipedia** | Linked article when present, otherwise an English Wikipedia search using the title and media type. |
| **Rotten Tomatoes**, **Metacritic** | A matching saved site URL, otherwise a title search. TV seasons and episodes use the show name. |
| **Open Library** | Opens the saved edition first, then the work. With neither, it uses a valid ISBN or searches by title and available year. Conflicting edition or work IDs lead to a title search. |
| **Goodreads** | Search by ISBN or by title and available year. |
| **IGDB** | Game page from `IGDB Slug` or a game search by title. |

## Jump to section

In Reading view, choose the tree icon **Jump to section** in the pane toolbar or run **Library: Jump to section**. Choose a heading to scroll there. The menu needs an indexed title in the matching media folder.

![Page type set to Movie with the Reset order button beside it](../images/appearance-jump.png)

In **Settings → Library**, expand **Jump to section** and choose **Page type**. Use the arrows to move a shortcut up or down. On desktop you can also drag rows by the grip. Use the switch beside each heading to show or hide its shortcut. **Menu preview** shows the enabled shortcuts in order. **Reset order** restores the default order for that page type. Shortcuts you turned off stay off. Changes save as you make them and leave the file’s heading order intact.

| Page type | Default shortcut order |
| --- | --- |
| **Movie** | Quick note, Notes, Review, Details, Connections, Box office, Credits, Readwise, Supporting material |
| **TV show** | Quick note, Series review, Seasons, Connections, Credits, Readwise, Supporting material |
| **Season** | Quick note, Season review, Episodes, Readwise, Supporting material |
| **Episode** | Review, Summary (when visible), Credits, Readwise |
| **Book** | Quick note, Notes, Details, Connections, Readwise, Highlights, Supporting material |
| **Game** | Quick note, Notes, Playthroughs, Review, Details, Screenshots, Connections, Credits, Readwise, Supporting material |

The actual menu uses the note’s headings. A shortcut generally needs a unique level-two heading with content, such as `## Notes`. Another `### Notes` in the same file makes that destination ambiguous. **Readwise** also matches `## Marginalia`. A Quick note callout alone supplies no heading. The page header and episode navigation have no shortcuts.

[Note templates](templates.md) · [Media note controls](../notes/controls.md) · [Library settings](../reference/settings.md)
