# Library for Obsidian

Library is a plugin for Obsidian that lets you search for **movies, television shows, video games and books**, add them to your vault as detailed Markdown notes and organize them into a library.

[Installation](#installation) · [Documentation](#documentation) · [Features](#features) · [Sources](#sources) · [Roadmap](#roadmap) · [Contributing](#contributing) · [A note on AI](#a-note-on-ai)

![Searching TMDB for Little Women. The preview shows Greta Gerwig’s 2019 film and the option to add it to the queue.](docs/images/setup-movie.png)

Library is built around three components:

| Component | What you can do |
| --- | --- |
| **1. [Create and update notes](docs/import/add.md)** | Search a catalog, choose a result and save its metadata and artwork using a powerful search GUI. Turn on **Markdown only for new media notes** if all you want is properties and ordinary Markdown. You can still update a title or log activity through detailed command palette controls. |
| **2. [Browse and organize your library with custom Bases](docs/bases/views.md)** | Use six custom views for Obsidian Bases to browse covers, reorder a queue, rank your favourite films of the year or edit several notes without leaving the Base. |
| **3. [Use custom widgets for interactive media notes](docs/notes/controls.md)** | Put controls and live views directly in your media and index notes. Log a rewatch, check off an episode, save a passage from a book or pick up a game where you left off, all within the note backed by properties. |

The interactive sections are written in TypeScript. You can [arrange them visually](docs/customize/templates.md) to customize your media note templates.

## Features

- **[Build your collection.](docs/import/add.md)** Search by title, paste a catalog link or match a list of titles. If you want to import your current collection, review changes before refreshing existing notes.
- **[Track what you watch, read and play.](docs/library/history.md)** Keep your history organized with separate dates, grades and notes for rewatches, rereads and playthroughs. Record individual TV episodes and reading/gaming sessions.
- **[Search your collection.](docs/search/search.md)** Select a director, year or score on a note to search your library. Export a supported search to an Obsidian Base to see new matches later, or copy the current results into a new playlist you can reorder.
- **[Write in your notes.](docs/library/writing.md)** Whether you are updating a quick note, writing a review, taking notes on your book, or annotating the margins of an interactive widget, your text is the focus. Search reviews across collections and turn an annotated book passage into a separate note.
- **[Build your own layouts.](docs/customize/templates.md)** Set a default for each kind of note. Preview the changes on selected older notes and skip conflicts. Routine updates preserve your writing and hand-arranged sections.

![A movie note with artwork, watch history, grade and controls for logging a rewatch.](docs/images/movies-header.png)

<details>
<summary><strong>Full feature list, including each Base view and interactive page</strong></summary>

- **[Catalog search and import](docs/import/add.md)**
  - [Search TMDB for movies and TV shows](docs/import/add.md#search-and-filter).
  - [Search Open Library or Google Books by title or author](docs/import/add.md#add-book).
  - [Search IGDB for games and compare releases and platforms](docs/import/add.md#add-game).
  - [Browse suggestions](docs/import/add.md#catalog-controls) with **Discover** on TMDB or **Discover recent releases** on IGDB.
  - Check **[Coming soon](docs/import/add.md#catalog-controls)** for movies, TV shows and games with catalog release dates in the next six months.
  - [Paste a supported TMDB, IMDb, Letterboxd, Goodreads, Open Library, Google Books, IGDB or Steam link](docs/reference/links.md#catalog-urls-and-ids) into Add to find and preview the item before saving.
  - [Preview artwork, credits, release dates and descriptions](docs/import/add.md#select-and-preview) before saving.
  - Open **[Details…](docs/import/add.md#select-and-preview)** on a selected movie to check the cast and synopsis, add a Quick note and choose playlists.
  - [Check for existing notes](docs/import/add.md#after-adding) and distinguish remakes, adaptations and editions.
  - [Add a title directly to a queue, backlog or another supported status](docs/import/add.md#commands-and-destinations).
  - [Paste a list of titles, review matches](docs/import/lists.md#review-the-matches), replace individual matches and skip duplicates.
  - [Add a pasted list to a playlist](docs/import/lists.md#status-and-playlist) in supported movie and book folders.
  - [Create a title manually](docs/import/add.md#add-without-lookup) without a catalog lookup.
- **[Markdown notes and properties](docs/reference/properties.md)**
  - [Create one to four standard collection folders](docs/setup/folders.md#set-up-your-library) in one step or choose existing folders. Optionally link catalog services and create Home and collection pages.
  - Choose a vault folder for each media type and [preview which notes Library recognizes](docs/setup/folders.md#preview-collection).
  - Save titles as editable Markdown files with [Obsidian properties](docs/reference/properties.md#reading-the-properties).
  - Save new media notes as [ordinary Markdown and properties without plugin blocks](docs/customize/appearance.md#hide-controls-or-save-markdown-only).
  - Choose whether to [write your personal letter grade in the body](docs/reference/properties.md#letter-grades-in-markdown) of Markdown-only media notes.
  - [Use existing title notes](docs/setup/folders.md#choose-a-folder) alongside newly imported files.
  - Edit properties, [write reviews and add your own headings, links and notes](docs/reference/properties.md#writing-and-generated-sections).
- **[Metadata and artwork](docs/import/updates.md)**
  - [Preview changes to an existing title](docs/import/updates.md) before refreshing its metadata.
  - [Correct a movie match](docs/import/updates.md#change-a-movie-match) or [link a book to an Open Library record](docs/import/updates.md#book-editions).
  - Display saved [Rotten Tomatoes scores](docs/setup/services.md#ratings-and-box-office) and filter your collection by score.
  - [Refresh TV series details, season guides and episode information](docs/import/updates.md#update-series-and-update-season). Optionally [check TMDB for new episodes each day](docs/notes/tv.md#new-episodes).
  - [Recalculate release phases](docs/import/updates.md#sync-release-dates) from saved dates for movies, shows and games.
  - [Choose movie and TV posters and banners, season posters and game covers](docs/import/artwork.md#change-poster-and-change-banner).
  - [Embed movie stills from TMDB](docs/import/artwork.md#browse-stills) and [save selected game screenshots](docs/import/artwork.md#choose-screenshots) as local attachments.
  - [Preview and save selected sections of a Wikipedia article](docs/import/updates.md#from-wikipedia) in a title note.
- **[Interactive Library pages](docs/library/collections.md)**
  - **[Library home](docs/library/home.md)**
    - Switch the collection counts between **All** and **Not started**. Search all four collections from Home.
    - Resume a show, book or game. See the next unfinished title in playlists you follow.
    - Check new episodes and upcoming releases. Browse recent additions, finishes and the Highlighted lately shelf.
    - Compare finishes with the same point last year and see how many hours of film you watched.
    - Select a month to see what you finished or revisit the same month in past years.
  - **[Collection indexes](docs/library/collections.md)**
    - Switch collections, search within one collection or select a section count to jump to its heading.
    - Browse the queue, backlog, favourites, playlists and completed titles.
    - Resume active shows, books and games at the top of new indexes. Movies opens without a second Queue preview.
    - Collapse counts and shelves independently. Each page remembers your choices on this device.
  - **[Movies](docs/library/collections.md#read-the-shelves)**
    - Browse Queue and revisit films in Watched, including films you’ve queued again.
    - Add a film directly to the queue, backlog or index.
    - Use **[Have you seen these?](docs/library/catch-up.md#movies--have-you-seen-these)** to record when and where you watched imported films.
  - **[TV](docs/notes/tv.md)**
    - See active shows in Watching, ordered by recent activity.
    - Check watched and total episode counts, then open a show to continue.
    - Revisit inactive shows in [Waiting on you](docs/library/catch-up.md).
  - **[Books](docs/notes/books.md)**
    - See reading progress bars based on the current page and the book’s page count.
    - Turn on **Wishlist for books and games** to separate books you want to borrow or buy from your backlog.
    - Open [Catch up](docs/library/catch-up.md) to fill in missing dates and grades for finished books.
  - **[Games](docs/notes/games.md)**
    - Browse Playing, Queue and Backlog. Enable Wishlist to track games you want to get.
    - [Filter the backlog by estimated length](docs/library/collections.md#games--backlog-by-length). Choose Evening, Weekend, A few weeks or Long.
    - Record an outcome for games with playtime but no result. Return to skipped games later.
  - **[Yearly recap](docs/library/home.md#your-year)**
    - Open a recap such as **Your 2026** and switch to earlier or later years with recorded finishes.
    - Compare finish totals by collection and find your busiest month. See your first and last titles after two finishes.
    - See a top pick per collection from your graded finishes. `Year Rank` takes priority only for titles released in the recap year.
    - Search that year’s reviews for a favourite line and save it on the recap with a link to the source.
  - **[Reviews](docs/library/writing.md)**
    - Search review text across all four collections and combine media, grade and year filters.
    - Include quick notes and TV episode reviews, or browse full reviews alone.
    - Expand a review, open its original note or follow the link to Margins.
  - **[Margins](docs/library/writing.md#margins)**
    - Search your annotations on book highlights by text, year or topic.
    - Show only questions or open the source book.
    - Turn an annotation and its highlight into a separate Markdown note, or reopen the linked note.
  - **[Theaters](docs/library/references.md#theaters)**
    - Choose **Add theater…** during a watch, search by name or city and create a linked venue note.
    - Compare visits with distinct films and check the latest visit for each movie.
    - Open a map for a saved address or log a watch with the theater already selected.
- **[Library sidebar and activity views](docs/library/history.md)**
  - **[Now](docs/library/home.md#now)**
    - Open the sidebar from the ribbon to see the first five titles across all four queues.
    - Open a queued title, review recent changes or undo a supported edit from the current session.
  - **[Timeline](docs/library/history.md)**
    - Browse dated activity across collections and filter by year and medium.
    - Compare the number of entries with the number of distinct titles.
    - Open an entry to inspect that title’s history and return to the filtered timeline.
  - **[Title history](docs/library/history.md#view-title-history)**
    - Search for a title or start from the current note.
    - Review watches, episodes, reading sessions or playthroughs with the dates and details you recorded.
  - **[Waiting on you](docs/library/catch-up.md)**
    - Find shows and games with no activity date or more than 30 days since their last activity.
    - Continue a title, mark it finished, return it to the backlog, drop it or decide later.
  - **[Saved items](docs/search/saved.md#saved-items)**
    - Find a saved search or playlist by name, details or query text.
    - Run a saved search against your current library and narrow the results by title or file path.
    - Open a playlist or copy the current results into a new playlist in the same order.
- **[Interactive title notes](docs/notes/controls.md)**
  - View artwork, credits, release details, status, grade and progress in the [note header](docs/notes/controls.md#media-header).
  - [Start the next action directly](docs/notes/controls.md#page-actions-and-more) from a movie, show, season, episode, book or game.
  - Change status, set a grade or mark a favourite with [Quick actions](docs/notes/controls.md#quick-actions).
  - [Capture a quick note](docs/notes/controls.md#quick-note) or edit a review separately from the activity log.
  - Type `@` in the editor to [find and insert a title link](docs/reference/links.md#link-a-title-in-the-editor).
  - [Open a title card from a link under the cursor](docs/reference/links.md#show-card-for-link-under-cursor).
  - [Follow links to catalog entries](docs/customize/appearance.md#header-links), reviews and reference sites.
  - [Open actions from file menus](docs/reference/links.md#file-menu) and supported links.
  - Use the same note in [Reading view and Live Preview](docs/customize/appearance.md).
- **[Search and discovery](docs/search/search.md)**
  - [Search your whole library](docs/search/search.md#library-search) or narrow the search to one media type.
  - [Filter by title, creator, genre, year, decade, status, grade, favourite or playlist](docs/search/syntax.md#fields-in-all-four-collections).
  - Use [media-specific filters](docs/search/syntax.md) for cast, runtime, scores, networks, page count, platforms and playtime.
  - [Sort results and group them by a property](docs/search/search.md#sort-group-and-copy).
  - [Combine filters, exclude matches and search within year or number ranges](docs/search/syntax.md#operators).
  - Select a name, year, runtime or score in a title header to [open a filtered library search](docs/search/search.md#search-from-a-title-note).
  - [Save a named search](docs/search/saved.md#saved-items), reopen it with current results and refine its filters.
  - [Export supported searches to an Obsidian Base or embed a view in a note](docs/search/saved.md#use-in-a-note).
  - Browse related titles in [Connections](docs/search/connections.md) by creator, franchise, year and other shared details.
  - [Switch Connections between cards and a table](docs/search/connections.md#layout-and-order). [Pin titles or hide suggestions](docs/search/connections.md#pin-or-hide-a-title) on eligible movies, shows and games.
  - See provider recommendations under [More like this](docs/search/connections.md#more-like-this) on eligible completed movies, shows and games.
- **[Playlists](docs/library/playlists.md)**
  - [Create playlists](docs/library/playlists.md#new-playlist) of movies, whole TV shows, books or games.
  - [Copy the current results of a search or saved search into a playlist](docs/search/saved.md#create-playlist) once.
  - [Preview the playlist name, file path, title count and order](docs/library/playlists.md#create-from-search-or-pasted-text) before creating it.
  - [Create a playlist from Quick actions or a title note](docs/library/playlists.md#add-from-a-title-note) with that title as the first item.
  - [Add titles from a playlist](docs/library/playlists.md#add-titles-from-the-playlist) or link a title to an existing playlist from its note.
  - [Reorder titles and remove members](docs/library/playlists.md#move-or-remove-a-member) from editable playlists while keeping the title notes.
  - [Follow a playlist on Home](docs/library/home.md#continue-and-recent-activity) to see its next unfinished title.
  - [Copy a playlist as a title list](docs/library/playlists.md#more), with or without grades.
  - [Write a Quick note on a playlist](docs/library/playlists.md#playlist-header), mark it complete or reopen it without changing any title’s status.
- **[Custom views for Obsidian Bases](docs/bases/views.md)**
  - **[Library posters](docs/bases/views.md#library-posters)**
    - Browse a cover grid with title, year and a detail of your choice.
    - Choose the property shown as a badge. Show or hide progress bars and favourite hearts.
    - Put downloaded games first or keep the Base’s sort order.
    - Edit a title from its poster or select several titles to change them together.
  - **[Library up next](docs/bases/views.md#library-up-next)**
    - See queue positions, next steps and reading progress, with unranked titles listed separately.
    - Drag a title, use the keyboard or choose a move from the row menu to reorder an eligible queue.
    - Tidy queue positions or use **Playlist order** to keep the Base’s sort order and hide move controls.
  - **[Library watch timeline](docs/bases/views.md#library-watch-timeline)**
    - Browse activity by month, newest first, including repeat watches and rereads.
    - Choose a date property for each media type and a separate one for TV episodes.
    - Jump to a month in an ungrouped timeline or expand Undated to see entries without usable dates.
  - **[Library chart](docs/bases/views.md#library-chart)**
    - Count notes, total a numeric property or calculate an average.
    - Group by one property, split by another and group dates by month or year.
    - Read values in the built-in table or use the optional Charts plugin for bars, horizontal bars and lines.
  - **[Library best of the year](docs/bases/views.md#library-best-of-the-year)**
    - Filter a Base to a year and compare ranked and unranked titles.
    - Insert a title by grade, move it to a specific place or remove its rank.
    - Tidy ties and gaps, save the order in `Year Rank` and undo a ranking change.
  - **[Library upcoming releases](docs/bases/views.md#library-upcoming-releases)**
    - Browse releases from today onward in a calendar and an agenda.
    - Select a date to highlight its titles, jump to the next release or expand No date yet.
    - Choose a date property or use `First Aired` for TV and `Release Date` for other titles.
- **[Movie tracking](docs/notes/movies.md)**
  - [Log first watches and rewatches](docs/notes/movies.md#log-watch-and-log-rewatch) with dates, grades and viewing notes.
  - [Record a service, format or theater](docs/notes/movies.md#watched-on). Reuse recent names or forget a suggestion.
  - [Log a watch from a theater note](docs/library/references.md#theaters) and browse films you’ve seen there.
  - Keep a film review alongside [separate notes for each viewing](docs/notes/movies.md#where-viewings-are-saved).
  - [Review previously imported films](docs/library/catch-up.md#movies--have-you-seen-these) and mark which ones you’ve seen.
- **[TV tracking](docs/notes/tv.md)**
  - [Browse shows, season guides and individual episode notes](docs/notes/tv.md#show-and-season-notes).
  - [Find the next unwatched episode](docs/notes/tv.md#log-one-episode) and continue watching.
  - [Mark episodes watched or unwatched and correct a saved date](docs/notes/tv.md#change-a-date-or-mark-unwatched) on an episode note.
  - [Grade and favourite individual episodes](docs/notes/tv.md#episode-actions) in a season guide.
  - [Cycle a show’s status](docs/notes/tv.md#show-and-season-notes) and resume watching.
  - [Review individual episodes](docs/notes/tv.md#review-episode) and grade seasons.
  - [Mark an entire season watched](docs/notes/tv.md#mark-season-watched), [finished or abandoned](docs/notes/tv.md#finish-a-show-or-season).
  - [Edit show and season dates](docs/notes/tv.md#dates-and-history) and [check for newly aired episodes](docs/notes/tv.md#new-episodes).
- **[Book tracking](docs/notes/books.md)**
  - [Record the current page, reading progress and dated reading notes](docs/notes/books.md#status-and-progress).
  - [Log a finish, correct a finish date or start a reread](docs/notes/books.md#log-finished-edit-finish-and-read-again).
  - Keep [separate grades and dates for successive reads](docs/notes/books.md#log-finished-edit-finish-and-read-again).
  - [Save a passage with an optional annotation and turn it into a separate note](docs/notes/books.md#make-a-note-from-a-highlight).
  - [Fill in missing finish dates and grades](docs/library/catch-up.md) for completed books.
- **[Game tracking](docs/notes/games.md)**
  - Track the [primary platform, download status and estimated length](docs/notes/games.md#platform-downloaded-and-length).
  - [Start a playthrough](docs/notes/games.md#status-and-starting-a-playthrough), [log dated sessions](docs/notes/games.md#log-session) and track hours played.
  - [Edit playthrough dates, finish, abandon or discard a run](docs/notes/games.md#edit-dates-abandon-or-discard).
  - Play a game again and [keep previous playthroughs](docs/notes/games.md#playthroughs-and-session-journal).
  - [Sort games with recorded playtime](docs/library/catch-up.md) that still need a status.
- **[History and bulk actions](docs/library/history.md)**
  - [Log activity from anywhere in the vault](docs/library/history.md#log).
  - [Review one title’s history](docs/library/history.md#view-title-history) or browse activity across the library.
  - [Revisit shows and games that have been inactive](docs/library/catch-up.md) for a while.
  - [Change status, add to a queue or toggle favourites for multiple titles](docs/bases/actions.md#select-several-titles) at once.
  - [Add a selection of movies, books or games to a compatible playlist](docs/bases/actions.md#select-several-titles).
  - [Copy selected titles with or without grades](docs/bases/actions.md#select-several-titles).
  - [Reorder queues](docs/bases/actions.md#move-a-queue-row) and tidy their positions.
  - Review recent changes and [undo supported edits](docs/help/undo.md#which-changes-can-i-undo), including batches.
- **[Visual note templates](docs/customize/templates.md)**
  - [Arrange sections in media notes and collection indexes](docs/customize/templates.md#arrange).
  - [Show or hide Quick note and Summary](docs/customize/templates.md#arrange) at the top of a note.
  - [Include your own Markdown](docs/customize/templates.md#add-writing) in new notes.
  - [Set a default layout](docs/customize/templates.md#preview-and-save) for future notes of each type.
  - [Select existing notes, compare before and after](docs/customize/templates.md#choose-existing-notes), and skip conflicts.
  - [Keep hand-arranged sections in place](docs/import/updates.md#what-happens-to-my-writing-and-layout) during routine updates.
- **[Commands and display settings](docs/reference/settings.md)**
  - Search [Page actions](docs/notes/controls.md#page-actions-and-more) for commands available on the open note, including in Source mode.
  - [Open supported Library actions](docs/reference/links.md#obsidian-uri-actions) through `obsidian://jack-library` links.
  - [Use direct commands](docs/reference/commands.md#note-actions) and assign Obsidian hotkeys with note controls hidden.
  - Choose the shortcuts in **[Jump to section](docs/customize/appearance.md#jump-to-section)** and put them in order.
  - Enable [up to 44 collection section commands](docs/reference/settings.md#collection-section-commands), including **Games: Playlists** and **Movies: Search**, depending on the headings present. The five main Open commands are available by default.
  - Use the default **[Obsidian](docs/reference/settings.md#appearance)** appearance or switch to **Apple**. Turn off animations on this device.
  - [Choose whether to show titles and use text or icons in note headers](docs/reference/settings.md#media-pages).
  - [Choose which header links appear](docs/customize/appearance.md#header-links) for each media type.
  - [Show automatic headers and widgets independently of interactive Library blocks](docs/customize/appearance.md#hide-controls-or-save-markdown-only).
  - [Prefill a first finish with today or the title’s release date](docs/reference/settings.md#notes-and-logging). Adjust the day or week with the date arrows.
- **[Maintenance and integrations](docs/help/checkup.md)**
  - [Run Checkup](docs/help/checkup.md#what-each-check-looks-for) to find possible duplicates, missing artwork and unusual grades.
  - [Dismiss Checkup findings](docs/help/checkup.md#skip-dismiss-or-bring-back-a-finding) and revisit them later.
  - [Compare duplicates, keep both copies or redirect links](docs/help/checkup.md#duplicates) before moving an eligible duplicate to Trash.
  - Review suggested repairs and [recover unsaved drafts](docs/help/undo.md#keep-an-unsaved-draft) where available.
  - [Move an eligible title note to Trash](docs/notes/controls.md#page-actions-and-more) after confirmation.
  - [Set the metadata cache duration](docs/setup/privacy.md#cache-lifetime) and [manage service credentials per device](docs/setup/services.md).

</details>

## Sources

| What you’re looking up | Source | What you need |
| --- | --- | --- |
| Movies, TV shows, seasons, episodes, cast and artwork | [TMDB](https://www.themoviedb.org/) | One [TMDB API key](docs/setup/services.md#movies-and-tv) for both Movies and TV |
| Video games, platforms, covers and screenshots | [IGDB](https://www.igdb.com/) | A [Twitch client ID and client secret](docs/setup/services.md#games) from the same application |
| Book editions | [Google Books](https://books.google.com/) | Optional. Link your own key to search Google Books first. |
| Books and covers | [Open Library](https://openlibrary.org/) | No account or API key. Library starts at most [one catalog request per second](docs/setup/services.md#books). |
| Background articles | [Wikipedia](https://www.wikipedia.org/) and [Wikidata](https://www.wikidata.org/) | No API key |
| Movie theaters | [OpenStreetMap](https://www.openstreetmap.org/copyright) via Nominatim and Overpass | No API key |

You can link an existing Obsidian secret or enter a new key during setup. Link credentials on each device where you use the catalog.

Catalog searches can send what you type to the provider. Pasting a Letterboxd or Goodreads link can load that page. Opening a note can fetch artwork, articles or recommendations. Automatic checks for new TV episodes are off by default. [See which requests Library makes and what it saves locally.](docs/setup/privacy.md)

## Installation

Library 1.0.0 requires **Obsidian 1.11.4 or later**. Install it in each vault where you want to use it.

**With BRAT**

1. Install and enable [BRAT](https://github.com/TfTHacker/obsidian42-brat) from **Settings → Community plugins → Browse**.
2. In **Settings → BRAT**, select **+** beside **Beta plugin list** (**Add beta plugin**).
3. Enter `TomBunting1243/library` in **Repository**, then press Tab or tap outside the field. No GitHub token is needed.
4. Choose **Latest version** to follow updates or **1.0.0 (Prerelease)** to stay on this beta. Select **Add plugin**.
5. If **Enable after installing the plugin** is off, enable **Library** in **Settings → Community plugins**.

**Manual installation**

1. Open [Public Beta 1 (1.0.0)](https://github.com/TomBunting1243/library/releases/tag/1.0.0). Under **Assets**, download `main.js`, `manifest.json` and `styles.css` from that release.
2. In your vault, create `.obsidian/plugins/jack-library/`. If you use a custom configuration folder, substitute its name for `.obsidian`.
3. Put all three files directly inside `jack-library`. Restart Obsidian.
4. Open **Settings → Community plugins**, turn on community plugins if prompted and enable **Library**.

In **Set up your library**, choose the collections you want, select their folders and connect your catalogs. You can create the collection pages together or skip them. To reopen setup, run **Library: Set up collections**.

**Already using Library?** In **Settings → Library → About → Version**, check for `1.0.0 · build 78ceb678`. If 1.0.0 shows another build, [reinstall Public Beta 1](docs/setup/install.md#reinstall-public-beta-1). [Back up your installation](docs/setup/install.md#update-an-existing-installation) and keep the `jack-library` folder. Use one updater for Library in each vault. Library reuses your settings, and Obsidian keeps hotkeys for commands whose IDs haven’t changed. To use hotkeys for individual collection sections, turn on **Settings → Library → Collections → Collection section commands**.

## Documentation

The [Library manual](https://tombunting1243.github.io/library/) walks you through setup and your first import. It’s a rough, AI-assisted draft. One of my first priorities is to rewrite it myself. If a step is wrong or a screenshot is out of date, please open an issue and tell me which page you were on.

- [Set up folders](docs/setup/folders.md) and [get your API keys](docs/setup/services.md)
- [Add a title](docs/import/add.md), [import a list](docs/import/lists.md) or [update existing notes](docs/import/updates.md)
- [Search syntax](docs/search/syntax.md), [saved searches](docs/search/saved.md) and [playlists](docs/library/playlists.md)
- [Custom Base views](docs/bases/views.md), [note templates](docs/customize/templates.md) and [appearance](docs/customize/appearance.md)
- [Commands](docs/reference/commands.md), [settings](docs/reference/settings.md) and [properties](docs/reference/properties.md)
- [Try the Friday Night example vault](docs/examples/README.md) or [troubleshoot a problem](docs/help/troubleshooting.md)

## Roadmap

### My immediate priorities

- **Write all of the documentation myself. **To get this plugin out for public beta, I relied on AI to draft documentation. The artificial syntax and some of the organization decisions really bug me, so I would like to rebuild the whole thing from the ground up.
- **Add custom template syntax.** I want to let you place individual properties anywhere in your text using a syntax inspired by Templater and Media DB. The current visual editor works at the section level, but the next step here is allowing full customization so you can build your wholly custom templates.
- **Make more of Library customizable.** Start with status names, frontmatter properties and the controls each widget displays. There is Much More work to be done.

### Features I’ve Built for Myself and Would Like to Allow You To Use.

- **Plex, Radarr and Sonarr.** Browse and manage a Plex library from a note, queue a download, watch its progress and start playback in Plex or Infuse.
- **People and Company Notes. **Rich and dynamic notes for people and associated organizations, including directors, game development studios, authors, consoles, publishing companies and more.
- **Readwise Integration.** Sync book highlights and reading progress automatically.
- **More media types.** Keep notes on podcasts, YouTube videos and articles.

### Things I want to add

- **Sync game libraries and progress with Steam, PlayStation Network and Xbox.**
- **Give every interactive widget its own customization options.**
- **Use one Add interface to search across media types.**

## Contributing

**Notice something wrong?** Open an issue with the steps to reproduce it, what you expected and what happened. Please include your Obsidian version, platform and Library build from **Settings → Library → About**. For anything that could expose a key or damage a vault, [follow the private reporting instructions](SECURITY.md).

**Have a feature request?** Open an issue and tell me what you’d like to do in your vault. If it makes sense for Library, I’ll add it to the roadmap.

**Want to fix or add something yourself?** I’m always looking for help. [Build and test the plugin](CONTRIBUTING.md), then open a pull request. I’ll read every one.

## A note on AI

I do not know how to code. My technical skills, such as they are, are entirely self-taught. Every line of code in this plugin was generated by large language models from Google, Anthropic and OpenAI. The vast majority was written by Anthropic’s Opus family of models, with a pivotal final week of development led by OpenAI’s GPT-6.3 Astra.

I can give you a lot of qualifiers. I can tell you that I made the final call on every product, design and architectural decision. I’ve been working on Library for months, and on [similar, simpler media tracking tools for years](https://www.reddit.com/r/shortcuts/comments/aepuo5/consumer_a_easy_shortcut_for_creating_smart_and/). I’ve used [Obsidian since the beta](https://www.reddit.com/r/ObsidianMD/comments/qp9ffe/comment/hjshubu/), and I’ve spent a lot of time studying its API and how other plugins work.

My professional background is in digital media and research. I’m very familiar with the fear, trepidation and skepticism that many people justifiably feel about generative AI. Ultimately, I built Library for myself because the tool I wanted didn’t exist. I tried really hard to solve a problem I had.

I hope that putting the code here and continuing to work on it gives you a chance to audit it, ask questions, take it apart and adapt whatever you find useful for your own vault.

## Credits

Thank you to the Obsidian team and the plugin developers whose work I’ve learned from over the years. [Tasks](https://github.com/obsidian-tasks-group/obsidian-tasks), [Dataview](https://github.com/blacksmithgu/obsidian-dataview) and [Media DB](https://github.com/mProjectsCode/obsidian-media-db-plugin) were especially useful references for figuring out how to organize a sprawl of information into somewhat coherent documentation.

Library uses [Lucide](https://lucide.dev/) icons and the [YAML](https://eemeli.org/yaml/) parser. Theater data © OpenStreetMap contributors. This product uses the TMDB API but is not endorsed or certified by TMDB.

[MIT license](LICENSE) · [Credits and third-party licenses](NOTICES.md) · [Release notes](CHANGELOG.md)
