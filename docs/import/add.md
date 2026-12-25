# Add media

Run **Library: Add media** in Obsidian’s command palette to find a title in a catalog, create its Markdown note or change the status of a title you already have. The sheet opens on **Add movie**. Click the title to switch between **Movies**, **TV**, **Books** and **Games**.

![Add movie with TMDB search suggestions, Discover and Queue selected](../images/add-start.png)

## Commands and destinations

| Command | Opens on | Other destinations |
| --- | --- | --- |
| **Library: Add movie** | **TMDB** → **Queue** | **Backlog**, **Index**, **Watched** |
| **Library: Add TV** | **TMDB** → **Watching** | **Queue**, **Backlog**, **Index**, **Finished** |
| **Library: Add book** | **Search** → **Queue** | **Reading**, **Backlog**, **Wishlist** (optional), **Index** |
| **Library: Add game** | **IGDB** → **Backlog** | **Queue**, **Wishlist** (optional), **Index**, **In progress** |

**Add to** sets the destination. **Queue** gives a title a position in an ordered list. **Backlog** keeps it for later without a queue position. **Index** catalogs it without scheduling it. **Watching**, **Reading** and **In progress** track current activity. **Watched** and **Finished** save `Completed` in the note’s `Status` property.

To track books or games you want to get, open **Settings → Library → Collections** and turn on [Wishlist for books and games](../reference/settings.md#collections). The switch starts off and applies to both collections in this vault. Use **Backlog** for a title you already have and **Queue** for one you plan to start next. **Wishlist** works with catalog results, **Add without lookup** and [list imports](lists.md#status-and-playlist). Turning it off keeps existing [Wishlist entries](../search/syntax.md#status-values).

These palette commands lock the destination for the selected medium. Reopen the ordinary command to choose a different one.

- **Library: Add movie to Queue**, **Library: Add movie to Backlog**, **Library: Add movie to Index**, **Library: Add movie to Watched**
- **Library: Add show to Watching**, **Library: Add show to Queue**, **Library: Add show to Backlog**, **Library: Add show to Index**, **Library: Add show to Finished**

The same commands use the [collection folders](../setup/folders.md) you selected. Setup suggests `Library/Movies`, `Library/TV`, `Library/Books` and `Library/Video Games`. A custom folder supplies the local titles and receives new notes. If setup opens, choose the missing folder. If the selection changes during a search, reopen Add and check the destination again.

## Search and filter

Choose the catalog to look up new titles or **Library** to search existing notes. Typing a catalog query sends it to the corresponding [service](../setup/services.md). A preview can fetch more details and artwork. The source tabs keep separate searches while the sheet is open. On a narrow screen, look below the source tabs for **…** and **Filters** when available.

![Dune (2021) selected in TMDB results beside its cast, writers, studio, site links and Quick note field](../images/add-results.png)

| Control | Effect |
| --- | --- |
| **Search and filter** | Type a title or a [filter expression](../search/syntax.md). Focus an empty field for up to five **Saved** and three **Recent** searches, available fields and suggested filters. Choose a suggestion with the arrow keys and Tab or Enter. Escape dismisses suggestions. |
| **Filters** | Opens the available filters on a compact screen. Wider layouts show individual controls. A field generally needs at least two available values to appear. A switch such as **Not in library** hides matches already in the collection. |
| **Exclude…**, **Include instead…** | Change whether the next value rules titles out or includes them. Use **Search … values…** in long menus to find a value. |
| **Remove** (×), **Clear**, **Clear filters** | Remove a single filter, clear a field from its menu or clear the active filters. Backspace at the beginning of the search box removes the last filter. |
| **List**, **Posters** | Switch between rows and a cover grid. Compact screens, Books and Coming soon start in List. Other wide searches start in Posters. Open **…** when the view buttons are hidden. Library remembers the view separately for compact and wide layouts on this device. |
| **Sort and group** | On a compact screen, look in **…** for the available sorts and groups. Select a sort again to reverse order or choose **Ascending** or **Descending** when available. **Group by …** adds headings. **No grouping** removes them. Sort and grouping preferences stay on this device. |
| **Save search…** | Enter a name and choose **Save**. Reapply it from the empty field. **Remove "…"** deletes the matching saved search. On a compact screen, look in **…** for the save or remove command. In book catalog search, the menu is named **View and saved searches**. |

Saved searches are separate for each medium and source. If Library finds an older list in this vault, it can show those searches until your first change. Saving or removing a search stores the resulting list on this device and leaves the older file untouched. [Saved searches](../search/saved.md) explains storage and reuse.

### Catalog controls

| Source | Filters | Sort and grouping |
| --- | --- | --- |
| Movies and TV **TMDB** | **Genre**, **Decade**, **Language**, **In library**, **Not in library**. TV also offers **Country**. | **Relevance**, **Popularity**, **TMDB rating**, **Year** for movies or **First aired** for TV, **Title**. Choose **Group by decade** or **Group by library**. |
| Books **Search** | Type `author:`, `publisher:` or `category:` with a value. | Catalog order. Google Books and Open Library results are shown separately. The menu offers views and saved searches. |
| Games **IGDB** | **Genre**, **Platform**, **Kind**, **Decade**, **In library**, **Not in library** | **Relevance**, **Most rated**, **IGDB rating**, **Release year**, **Title**. Group by kind or decade. |
| **Coming soon** | **Genre**, **In library**, **Not in library**, plus **Platform** for Games | Adds **Soonest** and **Group by month** to the catalog choices. Both start selected. |

**Discover** on an empty TMDB search loads suggestions. **Discover recent releases** browses IGDB.

**Coming soon** covers today through six months ahead. It uses TMDB’s primary release date for movies, the first air date for shows and IGDB’s first release date for games. A movie’s date can differ from its local opening. Type in **Search what’s coming** to find a particular title.

In an ordinary Add search, switching to **Coming soon** changes **Add to** to **Index**. Check the destination before saving. Leaving **Coming soon** restores your previous choice. A command with a locked destination keeps that destination.

For example, `Little Women rating:>=7` in Movies keeps title matches with a TMDB average of at least 7 out of 10 and at least 25 votes. With no title, `rating:>=7` uses Discover and requires at least 200 votes.

### Library controls

All four local searches offer **Status**, **Genre**, **Decade** and **Favourite**, with **Recently added** and **Title** as sort options. The other choices depend on the collection.

| Collection | Additional filters | Additional sorts and grouping |
| --- | --- | --- |
| Movies | **Director**, **Grade**, **Playlist**, **Watched**, **Oscar winner** | **Year**, **Grade**, **Rotten Tomatoes**, **Runtime**. Group by status, decade, genre or director. |
| TV | **Network**, **Airing**, **Created by** | **First aired**, **Seasons**. Group by status, network or decade. |
| Books | **Author**, **Playlist**, **In progress**, **Reviewed**, **Readwise** | **Author**, **Year**, **Pages**. Group by status, author or decade. |
| Games | **Platform**, **Franchise**, **Mode**, **Played**, **On Steam** | **Release year**, **IGDB rating**, **Metacritic**, **Length**, **Hours played**. Group by status, platform, franchise or decade. |

If you previously sorted shows by **Last watched**, **Last watched (imported)** keeps that order using dates in your notes. Choosing another sort removes the imported option from the menu.

## Select and preview

Tap or click a result to select it. Tap or click again to deselect it. With a keyboard, move through results with the arrow keys and toggle the selection with Enter or Space.

In a wide window, the preview appears beside the results. On a phone, press and hold a result to open its preview. After selecting a single title, you can also tap its name and chevron above the add controls when shown. The preview card offers **Close** and **Select** or **Deselect**. For Movies, **Details…** is a separate step for reviewing the title and editing add fields.

**Show more** expands a long description. **Show less** collapses it. Open **More details** or **Cast and details** for the remaining credits and facts. Links open in your browser. On a phone, a solid underline marks a direct link to the title. A dotted underline marks a search for the title on that site.

| Catalog | Links when available |
| --- | --- |
| Movies | TMDB, IMDb, Letterboxd, Wikipedia, Rotten Tomatoes |
| TV | TMDB, IMDb, Wikipedia, Rotten Tomatoes |
| Books | Open Library, Goodreads, Wikipedia |
| Games | IGDB, Metacritic, Wikipedia |

Choose the destination and use the button at the bottom, such as **Add to queue**. Command-Enter on macOS or Ctrl-Enter on Windows runs the primary action. Where swipe controls are available, swipe left for **Preview**. Swiping right can submit the title immediately at the current destination.

Paste a full URL into the search field to look up one item. A recognized link for another medium can switch the sheet. Pasting several lines opens [Add from a list](lists.md), with a separate set of supported links and destinations.

## Add movie

Search **TMDB** by title or paste a TMDB movie, IMDb title or Letterboxd film URL. Library reads the Letterboxd film page to find its TMDB ID. Select one movie. An existing match can show **Move to …** for a different status or **Update** for the current one.

Search for `Dune` and compare the year and director. In the [results above](#search-and-filter), **Index** marks David Lynch’s 1984 film and **Watched · B+** shows the viewing status and grade for *Dune: Part Two*. Select Denis Villeneuve’s 2021 film, choose **Queue** and click **Add to queue**.

A new movie uses the full release date from TMDB when available. If only the year is known, it can appear in the filename while `Release Date` stays empty. To check a saved movie’s catalog details, use [Update info…](updates.md#movie-and-game-matches).

In a wide window, edit the movie beside the results. On a phone, select one movie and tap **Details…**. Check the director, release date, runtime, synopsis and credits. Scroll past the links to edit **Quick note** and **Playlists**. Going back keeps these edits for the selected movie.

[![Dune in Details on a phone, with cast, writers, studio, source links and the start of Quick note](../images/add-mobile-details.png)](../images/add-mobile-details-1179x2556.png)

| Field | What to record |
| --- | --- |
| **Quick note** | Write a short reminder, such as who recommended the movie. |
| **Playlists** | Check the playlists you want the movie to join. Library looks for eligible notes in the `Playlists` subfolder of your selected Movies folder. |

![Add movie with Watched on set to Service or format and an editable Name field](../images/add-watch.png)

Choose **Watched** as the destination. In a wide window, fill in the viewing fields beside the results. On a smaller screen, **Log watch…** opens **Log watch** for a first viewing and **Log rewatch…** opens **Log rewatch** for a repeat. If you opened **Details…** first, choose **Continue** to reach the viewing fields. [View Log watch on a phone](../images/add-mobile-log-watch-1179x2556.png).

| Field | What to record |
| --- | --- |
| **Watched** | Pick a day through today. Use the calendar, the arrows for one or seven days, or **Today**, **Yesterday** and **Last week**. **On release** appears for a verified release day through today that differs from the other shortcuts. With **Default finish date** set to **Release date**, a first watch can start on that day. Otherwise it starts with today’s date. A rewatch always starts with today’s date. |
| **Watched on** | Leave **Not recorded** selected, choose **Service or format** to fill in **Name**, or choose **Theater** to select a venue. See [Watched on and recent names](../notes/movies.md#watched-on). |
| **Grade** | Choose **No grade**, A through D with plus or minus variants, or F. |
| **Favourite** | Mark the movie as a favourite. |
| **Review** | Write a review of the movie. |
| **Viewing notes** | Record the circumstances of this viewing. |
| **Review later** | When offered, leave **Review** empty and turn this on to add a reminder. |
| **Playlists** | Check the playlists you want the movie to join when the list appears. |

After you save a viewing with **Service or format**, Library remembers the name for this vault on this device. **Undo** leaves the suggestion in place. Choose **×** beside the name to forget the suggestion. Saved viewings keep the name.

Choose [Add theater…](../notes/movies.md#add-theater) to save a new venue separately. Closing Add movie afterward leaves the theater note in place. A rewatch records its own source.

Choose **Log watch** or **Log rewatch** to save the viewing.

## Add TV

Search **TMDB** by show name or paste a TMDB or IMDb title URL. A TMDB season or episode URL selects the series. Select one or more shows. Library uses the series ID to find existing notes. For a new show it imports the series and regular seasons into the selected TV folder. Specials (season 0) are excluded. A local series needs a TMDB ID for this operation. You can mark an existing show **Finished** without importing its seasons.

![The Studio in Add TV with its creators, two seasons, 20 episodes and returning status](../images/add-tv.png)

The preview groups season and episode counts with the show’s airing status. **Returning** describes the series. **Watching** is your own status. The preview can also show the network and the date of the next or most recent episode.

Choose **Finished** and select **Add to finished** for one show or **Add … shows to finished** for several. **Mark finished** opens for each selected show. **Grade** is required and offers A+, A, A−, B+, B, B−, C+, C, C−, D and F.

[![The Studio in Mark finished on a phone, with the date picker and Select disabled until you choose a grade](../images/add-tv-finished.png)](../images/add-tv-finished-1179x2556.png)

Set **Finished** to a day through today. Use the calendar, the arrows for one or seven days, or **Today**, **Yesterday** and **Last week**. **On release** appears when the first air date is eligible and differs from the other shortcuts. An existing valid finish date takes priority. Otherwise **Default finish date** can prefill an eligible release day.

To enter a date in words, type a phrase such as `2 weeks ago` in **Date phrase** and choose **Use …** or press Enter to apply the interpreted date. If you see **Not recognized**, clear the phrase or enter another one before continuing.

Choose **Select** to confirm the show or **Cancel** to skip it. Library submits the confirmed shows after the last prompt.

## Add book

Choose **Search** to look up a book online or **Library** to select a note you already have. Open Library needs no account. If you [link a Google Books key](../setup/services.md#books), title searches start there. For example, on Open Library, enter `How to Take Smart Notes` and check for Sönke Ahrens and **First published 2017** in the preview.

![How to Take Smart Notes in Add book with subtitle, author, first publication year and source links](../images/add-books.png)

| Search input | What to check |
| --- | --- |
| Google Books result or volume link | A Google Books result identifies a specific volume. **View on Google Books** opens its catalog page. Add rechecks the selected volume; it does not substitute another edition. The note stores the ID, source link and bibliographic facts, not Google’s cover or description. |
| Open Library title search or work link | **Open Library work** groups editions of a book. **First published** refers to the work. A cover can show a different printing from yours. |
| ISBN or Open Library edition link | For a specific copy, enter its ISBN alone, for example `9781635575637` for a 245-page edition of *Piranesi*. Check **Published**, **Publisher**, **Pages** and **ISBN** when available. If the ISBN returns no verified edition, check the number or paste the [edition link](../reference/links.md#catalog-urls-and-ids). |
| Goodreads book link | Library can read the Goodreads page, look up its ISBN on Open Library or search the configured catalog for its title. Review the results and choose the correct book. |

When you paste an edition link, Library can use its ISBN to fill in missing authors or cover art if Open Library confirms the same edition. Either detail can be absent.

Select one or more books. **Possible duplicate** means Library needs help distinguishing a match. Check the existing note under **Library** and compare authors, ISBNs and Open Library keys before trying again. Choose **Reading** to start now. Record a finish from the [book note](../notes/books.md#log-finished-edit-finish-and-read-again).

## Add game

Search **IGDB** by title. Paste an IGDB game URL or a Steam store app URL to resolve it through IGDB. Check the platform and release year. Select one catalog result at a time. To move several existing games, select them under **Library**.

![Stardew Valley in Add game with developer, play modes, platforms, genres and links](../images/add-game.png)

Use the developer and play modes to distinguish results with similar titles. **Platforms** lists up to six systems. In the example, **+5 more** means IGDB lists five additional systems for *Stardew Valley*.

**In progress** starts one game at a time. For a new game, Library first saves the note to **Backlog** and opens **Start playing**. Confirm the play details to change the status. Canceling that step leaves the new note in **Backlog**. To record a finish, use the [game note](../notes/games.md#finish-playthrough-and-log-finished).

## Add without lookup

Choose **Manual** near the title on a compact screen when offered. Its accessible name is **Add without lookup**, which is also the label on a wide screen. Use it on **TMDB**, **Search** or **IGDB** to create a note from a title without catalog details. For TV, choose a destination other than **Finished** first. For a book with no results, **Add without lookup…** can save the typed title directly. Choose **Edit title first** to review it.

![Manual title with a possible match, Open existing and the Save to path](../images/add-manual.png)

Enter **Title**, check **Add to** and read the proposed path under **Save to**. **Open existing** opens a matching note. If **Add separately** appears, choose it and confirm with the bottom button to create a different note. **Cancel** withdraws the separate choice. An occupied path requires a different title. Use the back arrow to return to search. For a watched movie, **Continue** opens the viewing fields. For a game, **Add and start…** opens the second step after saving.

## After adding

On a phone, a successful save clears the selection and hides the destination, **Details…** and the add button. The list keeps its scroll position and remembers the destination. Select another title to show the controls again.

The confirmation can offer **Open** for a saved note and **Undo** to reverse the change. Tap the **added** count, or the count for changes or rewatches, to see the saved titles. Closing the search leaves completed saves in place.

**Try again** repeats a failed search. If an add reports a partial save, check the saved count and titles before resubmitting. **Retry** appears for eligible failures with no writes. **Retry recovery** retries restoration after an interrupted change. **Retry Undo** repeats an unsuccessful Undo.

[Import a list](lists.md) · [Refresh catalog details](updates.md) · [Undo and recovery](../help/undo.md)
