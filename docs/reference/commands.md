# Command palette

Open Obsidian’s **Command palette** and type `Library:` to find a Library command. Type part of a name to narrow the list. For example, `Library: Open Movies` opens the Movies page. To assign a shortcut, search for the same name in **Settings → Hotkeys**.

![Obsidian’s command palette filtered to Library commands](../images/commands-palette.png)

Library registers 58 commands by default. Turning on [Collection section commands](settings.md#collection-section-commands) brings the total to 102. The palette shows only the commands available in the current tab. If a title action is missing, open the title in its selected collection folder and check its status. Some commands require Library to finish indexing.

[Navigation](#navigation) · [Add](#add) · [Collection sections](#collection-sections) · [Note actions](#note-actions) · [TV](#tv)

## Navigation

The five page commands use the locations below even when you choose different folders for title notes. **Create note** saves a missing page at the path shown in the confirmation. If an unrelated note already occupies that path, Library leaves it unchanged. Open it in Obsidian’s file explorer to inspect it.

| Command | Page |
| --- | --- |
| **Library: Open Library home** | Opens `Library/Library.md`. |
| **Library: Open Movies** | Opens `Library/Movies/Movies.md`. |
| **Library: Open TV** | Opens `Library/TV/TV.md`. |
| **Library: Open Books** | Opens `Library/Books/Books.md`. |
| **Library: Open Games** | Opens `Library/Video Games/Video Games.md`. |

### Search and activity

| Command | Effect |
| --- | --- |
| **Library: Open Now** | Opens **Now** in the right sidebar for current and queued titles. |
| **Library: Search** | Opens search across collections. |
| **Library: Browse saved searches and playlists** | Opens the browser for saved searches and playlists. |
| **Library: Log…** | Opens a title picker with logging options for the selected title. |
| **Library: View title history** | Opens a picker for one title’s activity history. |
| **Library: View timeline** | Opens the timeline across titles, with year and collection filters. |
| **Library: Show card for link under cursor** | Shows a preview card in the Markdown editor when the cursor is on a `[[wikilink]]` that resolves to a [title in a selected collection](links.md#show-card-for-link-under-cursor). |

### Setup and changes

| Command | Effect |
| --- | --- |
| **Library: Set up collections** | Set up standard folders in a new vault. With collections configured, choose folders, link services or manage Home and collection pages. |
| **Library: Checkup** | Opens the library checks once the index is ready. |
| **Library: Recent changes** | Lists recent Library changes and their available actions. |
| **Library: Undo last change** | Runs Undo for the latest eligible Library change, even if another note is open. **Nothing to undo** means no eligible entry remains. |

## Add

Choose a folder for the collection before adding a title. If Library opens setup, save the folder choice and run the command again. A catalog search sends the query to the selected service. Adding a result creates a note in the configured collection. While an Add request is pending, the other single-title commands may disappear.

| Command | Starting selection |
| --- | --- |
| **Library: Add media** | Opens the movie form with **Queue** selected. |
| **Library: Add movie** | Starts a movie search with **Queue** selected. |
| **Library: Add TV** | Starts a show search with **Watching** selected. |
| **Library: Add book** | Starts a book search with **Queue** selected. |
| **Library: Add game** | Starts a game search with **Backlog** selected. |
| **Library: Add from a list…** | Opens an empty list with **Movies** selected. Choose the collection before matching and the status afterward. |

### Fixed destinations

These forms omit the destination selector. To change the destination, close the form and use the general Add command for that collection.

| Command | Destination on save |
| --- | --- |
| **Library: Add movie to Queue** | Places the movie in **Queue**. |
| **Library: Add movie to Backlog** | Places the movie in **Backlog**. |
| **Library: Add movie to Index** | Places the movie in **Index**. |
| **Library: Add movie to Watched** | Starts a viewing log for **Watched** (`Status: Completed`). |
| **Library: Add show to Watching** | Places the show in **Watching**. |
| **Library: Add show to Queue** | Places the show in **Queue**. |
| **Library: Add show to Backlog** | Places the show in **Backlog**. |
| **Library: Add show to Index** | Places the show in **Index**. |
| **Library: Add show to Finished** | Adds the show to **Finished** (`Status: Completed`). |

## Collection sections

Turn on [Collection section commands](settings.md#collection-section-commands) under **Settings → Library → Collections** to register the 44 shortcuts below. The switch is off by default. **Library: Search** always searches across collections. **Library: Movies: Search** opens Search on the Movies page.

Each shortcut needs an existing Library collection page with the matching level-two heading. A page with just the same filename and headings does not qualify. In Reading view, the page scrolls to the section. In editing view, the cursor moves to the heading. **Search** focuses the collection search field when available.

With the default settings, the four new collection pages have 23 destinations across their status headings and **Search**. The other 21 shortcuts depend on optional headings for **Find**, **Wishlist**, **Upcoming**, **Favorites**, **Playlists** and **Finished playlists**. **Find** jumps to `## Find` on the page. To search, use **Search**. For example, the Books favorites shortcut appears when the Books page contains `## Favorites`. A heading inside an embedded note does not count.

**Wishlist for books and games** is off by default. Turn it on under **Settings → Library → Collections** to offer **Wishlist** in Add and **Set status…** for books and games. Existing notes keep their status when you turn it off. With section commands enabled, each Wishlist shortcut appears when Library finds a single `## Wishlist` heading on that collection page, even with Wishlist off. See [Index pages](../customize/templates.md#index-pages) for how to add the section to an existing page.

| Destination | Commands that jump there |
| --- | --- |
| Find | **Library: Movies: Find** · **Library: TV: Find** · **Library: Books: Find** · **Library: Games: Find** |
| Watching | **Library: TV: Watching** |
| Reading | **Library: Books: Reading** |
| Playing | **Library: Games: Playing** |
| Queue | **Library: Movies: Queue** · **Library: TV: Queue** · **Library: Books: Queue** · **Library: Games: Queue** |
| Backlog | **Library: Movies: Backlog** · **Library: TV: Backlog** · **Library: Books: Backlog** · **Library: Games: Backlog** |
| Wishlist | **Library: Books: Wishlist** · **Library: Games: Wishlist** |
| Index | **Library: Movies: Index** · **Library: TV: Index** · **Library: Books: Index** · **Library: Games: Index** |
| Upcoming | **Library: Movies: Upcoming** · **Library: TV: Upcoming** · **Library: Books: Upcoming** · **Library: Games: Upcoming** |
| Watched | **Library: Movies: Watched** |
| Finished | **Library: TV: Finished** · **Library: Books: Finished** · **Library: Games: Finished** |
| Favorites | **Library: Movies: Favorites** · **Library: TV: Favorites** · **Library: Books: Favorites** · **Library: Games: Favorites** |
| Playlists | **Library: Movies: Playlists** · **Library: TV: Playlists** · **Library: Books: Playlists** · **Library: Games: Playlists** |
| Finished playlists | **Library: Movies: Finished playlists** · **Library: TV: Finished playlists** · **Library: Games: Finished playlists** |
| Search | **Library: Movies: Search** · **Library: TV: Search** · **Library: Books: Search** · **Library: Games: Search** |

In Markdown, the TV playlist shortcuts target `## Playlists` and `## Finished playlists`. Collection search targets `## Lenses`. If that heading is absent, Library also recognizes a single `## Search` above the collection’s standard search block.

## Note actions

Open a movie, show, season, episode, book or game in its selected folder. The palette checks the note’s type, location and current status. A collection page has its own [section shortcuts](#collection-sections). Putting a title or playlist property on an unrelated note does not enable personal commands.

![Command palette filtered to Library Quick note and Quick actions](../images/commands-active-note.png)

| Command | Availability and effect |
| --- | --- |
| **Library: Jump to section** | In Reading view, choose a section of the active movie, show, season, episode, book or game. |
| **Library: Quick actions…** | Opens a sheet of actions for the active title or an eligible playlist. |
| **Library: Page actions…** | Opens a picker of actions for the active title, including in Source mode. Other eligible notes need a visible page menu. |
| **Library: Set status…** | Lists available statuses. During a [game playthrough](../notes/games.md), **In progress** leaves the run unchanged, **Finished** opens **Finish playthrough** and moving to another status asks for confirmation. **End and move** records the playthrough as abandoned. |
| **Library: Grade…** | Sets a grade on a completed title, a watched episode or an already graded title. A title with a grade also offers **Clear grade**. |
| **Library: Toggle favourite** | Immediately switches the note’s `Favorite` flag on or off. |
| **Library: Quick note…** | Opens the short note editor for a supported title or playlist. For example, a movie playlist belongs directly in the selected Movies folder’s `Playlists` subfolder. |
| **Library: Edit review…** | Opens the review editor for a movie, game or book in its collection folder. |
| **Library: Add to playlist…** | [Add the title to an existing playlist or create one](../library/playlists.md#add-from-a-title-note). For TV, select the show. |
| **Library: Update info…** | Opens catalog updates for a movie, book or game. Use the series or season commands for TV. |

### Movies, books and games

| Command | Availability and effect |
| --- | --- |
| **Library: Log viewing…** | Opens the viewing log for the current movie, including repeat viewings. |
| **Library: Add book highlight** | Opens the highlight form for the current book. |
| **Library: Update progress…** | Opens the reading progress form for a book that is still unfinished. |
| **Library: Log or edit finish…** | Edits a finished book’s completion record. Also records a first finish from **Reading** or **Queue** when there is no earlier finish, reread or completion count above zero. |
| **Library: Log session…** | Opens the session form for a game with `Status: In Progress` (**Playing**). |

## TV

Open the show for series actions, the season for its episode list or an episode note for a single watch. Library uses the links between these notes to identify the episode. A missing or ambiguous link can prevent a change. **Cycle TV status** and **Mark season abandoned** require the standard `Library/TV` folder to be selected.

| Command | Availability and effect |
| --- | --- |
| **Library: Continue watching** | From a show, opens the next unwatched episode without logging it. |
| **Library: Log next episode…** | On a show with a next episode available to log, opens the watch date picker. **Mark watched** saves the watch. |
| **Library: Cycle TV status** | Immediately advances the show’s status through **Watching** → **Queue** → **Backlog** → **Index** → **Watching**. Other statuses go to **Watching**. |
| **Library: Edit TV dates…** | Opens start and finish dates for a show or season. |
| **Library: Review episode** | Opens an episode review from its note or lets you choose an episode from a season. |
| **Library: Review next episode** | On a show, looks first for a watched episode without a grade, then for the next unwatched episode. On an unfinished season, selects the first aired episode still unwatched. |
| **Library: Mark season watched…** | On an unfinished season, opens a form for dates and grade. Saving completes the season and marks remaining aired episodes watched. |
| **Library: Mark season abandoned** | Immediately changes the season’s status to **Abandoned** and preserves recorded watches. |
| **Library: Mark episode watched** | On an unwatched episode note, records a watch dated today. |
| **Library: Mark episode unwatched** | On a watched episode note, clears the watch and its date. |
| **Library: Update series** | Checks the catalog for changes to the show and its existing notes. New seasons can appear in the results without creating notes. |
| **Library: Update season** | Checks the catalog for updates to the selected season and its episode guide. |

## Related controls

[Add titles](../import/add.md) · [Use note controls](../notes/controls.md) · [Undo a change](../help/undo.md)
