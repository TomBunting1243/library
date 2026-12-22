# Movies, TV, Books and Games

Open a collection from a tile on [Library home](home.md) or use its **Open** command in Obsidian’s command palette. Each index shows counts, status sections and a search panel for titles in the selected media folder.

![Movies index with Add movie, New, Sync, status counts and Search movies](../images/collections-movies.png)

| Command | Index note | Default sections, in order |
| --- | --- | --- |
| **Library: Open Movies** | `Library/Movies/Movies.md` | Queue, Backlog, Index, Watched, Search |
| **Library: Open TV** | `Library/TV/TV.md` | Watching, Queue, Backlog, Index, Finished, Search |
| **Library: Open Books** | `Library/Books/Books.md` | Reading, Queue, Backlog, Index, Finished, Search |
| **Library: Open Games** | `Library/Video Games/Video Games.md` | Playing, Queue, Backlog, Index, Finished, Search |

Turn on **Settings → Library → Collections → Wishlist for books and games** to use **Wishlist** for titles you want to get. Use **Backlog** for titles you already have and **Queue** for what’s next. Wishlist is off by default. When enabled, new default Books and Games indexes put Wishlist between Backlog and Index.

Changing the setting leaves existing notes and saved layouts alone. Turning it off keeps titles on Wishlist. You can still find them and move them to another status. Turn it back on to add titles to Wishlist again.

The **Libraries** chevron beside the page title switches between **Library**, **Movies**, **TV**, **Books** and **Games**. A check marks the current page. Collection totals appear after indexing.

## Create or locate a page

Use **Library: Set up collections** to choose the [title folders](../setup/folders.md). Use [Home and collection pages](../setup/folders.md#home-and-collection-pages) to create several indexes at once. The index paths above stay fixed when you change folders. If an index is missing, use its **Open** command or Home tile. Check the proposed path in **Create … note?** and choose **Create note**. **Undo** removes the new note if it remains unchanged. The title menu and section commands expect an existing page.

If Library can’t verify the page, check for a title note or conflicting collection at the reserved path. If the selected title folder becomes unavailable, choose a valid folder in Library settings. An empty collection shows the Add action and search without a row of zero counts.

### Jump to a section

Select a nonzero count to jump to the matching heading. **Search movies**, **Search TV shows**, **Search books** and **Search games** open [Collection Search](../search/search.md#collection-search) for that media type. The button works even if your index has no Search heading or search block. To jump from the palette, turn on [Collection section commands](../reference/settings.md#collection-section-commands) in **Settings → Library → Collections**. Some shortcuts appear only when the corresponding heading exists. In Source mode, or with **Settings → Library → Media pages → Interactive Library blocks** off, use **Library: Search** to search across collections.

The **Wishlist** count opens the matching `## Wishlist` section. If an older index has no such heading, selecting a positive count opens Search with `kind:book status:Wishlist` or `kind:game status:Wishlist`. With section commands on, **Library: Books: Wishlist** and **Library: Games: Wishlist** remain available for indexes with that heading even when Wishlist is off.

To add the section to an existing index, turn on Wishlist and open **Settings → Library → Notes and logging → Note templates → Arrange…**. Choose **Books index** or **Games index** and check that the layout includes Wishlist. Use **Choose existing notes…**, select the index and choose **Preview changes**. Review the [layout changes](../customize/templates.md#index-pages) before choosing **Apply to 1 note**.

Turning off **Automatic headers and widgets** or creating Markdown-only titles leaves the search block on a standard collection page available. Titles must finish indexing before they can appear.

Custom indexes can also supply **Find**, **Upcoming**, **Favorites**, **Playlists** or **Finished playlists**. Section commands depend on matching level-two headings. Books has no Finished playlists command. The TV shortcuts point to `## Playlists` and `## Finished playlists`. The default layout omits **Find**. An existing `## Find` heading has its own jump, separate from **Search**. A jump can fail if the heading is missing, duplicated or empty.

In Reading view and Live Preview, Library displays **Search** for the standard `## Lenses` heading. Source mode and internal links still use `Lenses`. Keep that heading for links such as `[[Movies#Lenses]]`. A custom `## Search` also works when it appears once above the standard search block with a blank line between them and there’s no `## Lenses` heading.

## Add and New

| Control | Action |
| --- | --- |
| **Add movie** | **Search and add…** opens Add media. **Add to queue…**, **Add to backlog…** and **Add to index…** preset the destination. **Log a watch…** starts a Watched addition. |
| **Add show**, **Add book**, **Add game** | Opens the [catalog search and add sheet](../import/add.md) for the collection. |
| **New** → **Add from a list…** | Opens the [list importer](../import/lists.md) with this collection selected. |
| **New** → **New playlist** | Creates a playlist note for this collection and opens its member picker. |
| **New** → **New person** | Movies only. Opens an existing person note or offers a TMDB lookup. |
| **Sync** → **Sync release dates** | Movies, TV and Games only. Reviews local status, release phase and tag changes before applying them. |

### New playlist

Enter a unique **Movie playlist name**, **TV playlist name**, **Book playlist name** or **Game playlist name**. Omit the `.md` extension. Library strips filename punctuation such as slashes and rejects names that would break a note link. **Cancel** closes a blank form. If you have typed a name, choose **Keep editing** to return or **Discard changes** to leave without saving.

Check **Saves to** for the destination and source folder. Choose **Create & add movies**, **Create & add shows**, **Create & add books** or **Create & add games**. The note exists before you pick titles. Closing the member picker leaves the playlist in place. Use the creation notice’s **Undo** to remove an unchanged new playlist.

Each collection saves playlists in `Playlists` under its selected title folder. For example, choosing `Reading` for Books keeps the index at `Library/Books/Books.md` and puts new playlists in `Reading/Playlists`.

Each playlist records its `Playlist Source Folder`. Changing the collection folder leaves existing playlists and membership links in place. If the playlist header shows a folder warning, [select the original folder again](playlists.md#reconnect-a-playlist) to resume editing.

### New person

![Choose a person from TMDB with department and numeric ID for similar names](../images/collections-person.png)

1. In Movies, choose **New → New person**. Enter **Name** and select **Search TMDB**. Library first checks for a matching person note. If it finds one, it opens that note.
2. When **Look up this person on TMDB?** appears, review the name and destination. Choose **Look up on TMDB** to send the name to TMDB, or **Cancel** to stop before the search.
3. For multiple matches, **Choose a person from TMDB** lists up to 20 people. Compare the department and TMDB ID, then select a match. A single match opens the profile confirmation directly.
4. In **Create person note?**, check the path and which movie and TV credits will link to title folders. Credits without an available folder stay as plain text. Choose **Create note** to save the profile, biography and available credits to `Library/People/<name>.md`, or **Cancel** to leave it unsaved.

Creating a person doesn’t add the titles in their filmography. **Undo** in the creation notice removes the unchanged profile.

### Sync release dates

![Sync release dates review showing the affected folder, note paths and Apply changes](../images/collections-sync.png)

This command reads the selected collection’s existing dates locally. It makes no catalog request. Check the folder, proposed note count, paths and individual changes before choosing **Apply changes** or **Cancel**.

| Property | Proposed change |
| --- | --- |
| `Status` | Converts Upcoming to Backlog and Complete or Finished to Completed. TV also converts Want to watch, Waiting, Unwatched and Planning to Backlog. |
| `Release Phase` | Completed and Abandoned become Released. Otherwise a valid `Release Date` or TV `First Aired` after today gives Dated. Today or earlier gives Released. Without a valid date, Library keeps Announced or assigns it to an undated Upcoming title. It can remove an unsupported phase. |
| `tags` | When the status changes, Library also updates an existing tag that exactly matches the old Library status. For example, `Status/Upcoming` becomes `Status/Backlog`. Other tags such as `Status/Research` stay intact. |

If a note uses lowercase `status`, Library updates that spelling. If both `Status` and `status` exist and disagree, Library skips the note. Resolve the difference in the note before trying again.

**Release dates already in sync** means no edits are pending. **Need review** counts notes Library couldn’t safely read or update. The final notice reports how many notes changed. **Undo** restores the applied changes while the notes and folder still match. A changed note can prevent restoration.

## Read the shelves

On a new index, **Watching**, **Reading** and **Playing** show only active titles. If none are active, the shelf disappears. Movies has no top shelf. Select the **Queue** count to jump to the full list in any collection.

Older pages and saved [index templates](../customize/templates.md#index-pages) can show **Up next** in `Queue Position` order on Movies or when another collection has no active titles. The **Up next** view in Bases is independent of these page layouts.

Use the chevron beside **Section counts**, **Waiting on you**, a shelf or **Backlog by length** to collapse or expand it. Library remembers the choice for that page on this device. Search and the main commands remain available.

**Backlog** holds titles for later. **Index** holds titles filed with that status. The total at the top counts every indexed title. A shelf shows up to 16 covers with a count for the full list. Scroll sideways when the last cover fades at the edge. One or two entries use compact rows.

| Collection | What differs |
| --- | --- |
| **Movies** | **Watched** includes `Completed` and films with watch evidence. A requeued film can appear in both Queue and Watched, so adding the status totals can count it twice. **Have you seen these?** reviews movies without a grade or watch record. |
| **TV** | **Watching** shows active series, ordered by recent activity. The progress bar uses watched and total episode counts when available. **Finished** uses Completed. |
| **Books** | **Reading** shows books in progress, ordered by recent activity. The progress bar compares `Current Page` with `Pages`. **Finished** uses Completed. Missing dates and grades appear in **Catch up**. |
| **Games** | **Playing** uses `In Progress`. **Finished** uses Completed. **Played but not sorted** reviews games with hours but no recorded outcome. |

TV and Games move inactive titles from Watching or Playing to **Waiting on you** after more than 30 days without recent activity, or when no activity date is available. These titles still count toward the collection total.

### Games · Backlog by length

![Games backlog with estimated lengths and the four time filters](../images/collections-length.png)

The fraction shows how many Backlog games have a positive **HLTB Main** estimate, in hours. It excludes games on Wishlist. The row appears with the first usable estimate. **Evening** includes up to 5 hours, **Weekend** up to 15, **A few weeks** up to 40 and **Long** over 40. The first three overlap. Selecting **Weekend** opens `kind:game status:Backlog length:<=15` sorted by length.

### Open or edit a title

In the top strip, select a cover to open its note or middle-click for a new tab. Use **•••** or long-press for the **Quick sheet**. Its changes save as you make them. The status sections below use compact rows for one or two titles and otherwise show up to 12 posters initially. **See all …** reveals the rest and **Show less** collapses them. While indexing, **See … so far** expands the available matches. Command-click or Ctrl-click a status poster for a new tab. Right-click or long-press for its file menu.

In the top strip, Command-click, Ctrl-click or Shift-click starts selection. Click again to toggle titles or Shift-click another title to extend the range. A visible Bases toolbar can also offer **Select**. The selection belongs to the tab.

| Selection action | Result |
| --- | --- |
| **Set status** | Offers shared statuses. **Wishlist** requires the setting and a selection containing only books or games. **· one at a time** marks choices that require individual details, such as starting a game playthrough. |
| **Add to queue** | Appends eligible titles and skips titles already in Queue. |
| **Add to playlist** | Opens the playlist picker for a selection of movies, books or games of one kind. |
| **Favourite** | Marks the selection as favourites. If all are already favourites, removes the mark from all. |
| **Copy** | **Copy as list** copies one title per line. **Copy with grades** includes available grades and requires at least one grade. |
| **Done** or Escape | Ends selection. Escape closes an open menu first. |

Changes affecting more than 50 notes ask for **Change** before writing. Use the result notice’s **Undo** to reverse a supported change.

## Search within a collection

![Movies search with one matching title, its preview and Save or export](../images/collections-search.png)

Enter words or a [search expression](../search/syntax.md) under **Search**. The count compares the matches with the size of this collection. Choose a title to open its note. On a phone, open **Filters** for the field menus and switches.

| To | Use |
| --- | --- |
| Filter a collection or preview a match | [Collection Search](../search/search.md#collection-search) |
| Change the result order, group titles or copy a list | [Sort, group and copy](../search/search.md#sort-group-and-copy) |
| Keep the query and its filters | [Save or export… → Save search](../search/saved.md#saved-items) |
| Save a list of the current matches in order | [Save or export… → Create playlist…](../search/saved.md#create-playlist) |
| Embed the results elsewhere | [Save or export… → Use in a note](../search/saved.md#use-in-a-note) |

[Catch-up answers](catch-up.md) · [Saved searches and exports](../search/saved.md) · [Playlist membership](playlists.md)
