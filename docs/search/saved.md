# Save or export search

On the collection index, choose **Search movies**, **Search TV shows**, **Search books** or **Search games**, then **Save or export…** above the results. Use **Name** to label the search, playlist or section in a note. Leave it blank to use the suggested name.

![Save or export the Greta Gerwig search with playlist and note options](../images/saved-export.png)

| Control | What it keeps |
| --- | --- |
| **Save search** | The query and filters for this collection. Reopening the search uses the currently selected folder. Sort and grouping stay in the search screen. |
| **Create playlist…** | A snapshot of the current matches in result order. Later edits to the playlist leave the saved search alone. |
| **Use in a note** | A live Library widget or embedded Obsidian Base. **Show as** and **Show** apply only to this export. |

## Saved items

Choose **Saved items** on Library Home or run **Library: Browse saved searches and playlists** from Obsidian’s command palette. Select a saved search to run it against the current collection. Select a playlist to open its note. Check the full path if two playlists share a name.

Keep playlists in `Playlists` inside the selected media folder. Saved items also lists eligible playlists in subfolders of the standard Movies, Books and Games playlist folders. Keep TV playlists directly in `Playlists`, normally `Library/TV/Playlists`.

![Saved items with two saved searches and the file paths for the After-hours TV and Screen adaptations playlists](../images/saved-items.png)

- **Filter saved items** matches names and details, including query text and playlist paths.
- **Filter titles** narrows a saved search by title or file path. Both filters ignore case. **Clear filter** appears if the filter finds nothing. **Show more** adds another 40 rows to the first 40.
- Select a title to open its note. **Back** returns from a search to the saved list. **Done** closes the window.
- In an empty list, **Search a library…** offers available library indexes. With no matches, **Refine search…** opens the criteria in the corresponding index when available. **Try again** reloads after a folder or saved data error.

To remove a saved search, select it from **Saved searches** in the medium’s search box, open **Sort, group and copy** and choose **Remove “name”**. To change a search, save the revised criteria under a different name and remove the old entry. Names must be unique within the medium.

### Where saved searches live

**Save search** stores the name, query and save time locally for this vault on this device. It creates no note. Removing a search leaves playlists, title notes and blocks containing the query intact.

If this device has no local saved searches yet, Library can read an existing saved-search file from an older installation. The first time you save or remove a search, Library copies the list with your change into local storage. The original file stays untouched. Later changes on this device stay local. To share a query across devices, [copy it into a note](#use-in-a-note).

## Create playlist

Wait for indexing to finish. Choose **Create playlist…** in the export window or inside a saved search. **Filter titles** applies to the whole saved result set. For example, if 45 books match and only 40 appear on screen, the review includes all 45 unless you narrow the list.

![Books published since 2000 playlist preview with its destination and five numbered results](../images/saved-review.png)

Check **Playlist name** and **Saves to**. The review shows the full note path and the folder supplying the matches. The example saves to `Library/Books/Playlists/Books published since 2000.md`.

Check **Current result order**. The review starts with five titles. **Show 50 more** or **Show all** with the total expands the preview. Each matching file appears once. There must be at least one match and the destination name must be unused.

**Cancel** leaves the notes unchanged. **Create playlist** creates a Markdown note with ordered links under `## Items` and a Base, then adds a link to the playlist in each title’s `Playlists` property. The playlist records `Media Type` and `Playlist Source Folder`. For TV, the playlist header counts linked shows. Use **Undo** in the creation notice to reverse the changes while the files still match. If the results, order or folder change during review, reopen the review.

A saved search finds new matches each time you run it. For example, save `status:Wishlist` in Books. Moving a book to **Reading** removes it from the search results. The playlist keeps the titles you reviewed, even if a title stops matching or you delete the search. Open the playlist to add titles or use the available row and order controls. Its Base reflects changes to those members, such as a book moving from **Reading** to **Finished**. If you change the collection folder, [reselect the original folder](../library/playlists.md#reconnect-a-playlist) to edit the existing playlist.

## Use in a note

**Show** offers **12** (default), **24** or **48** titles. The search count is the number found before that limit. All four formats omit grouping.

| Show as | Result |
| --- | --- |
| **Library · Posters** (default) | A poster grid using the query, filters and sort. |
| **Library · List** | The same live search in rows. Use **See all** and **Show less** in either Library layout. |
| **Base · Cards** | An embedded `base` block with a Library poster view and a native Cards view using `Cover`. |
| **Base · Table** | An embedded `base` block with a native Table view. Both Base formats limit each view to the chosen number. |

**Copy Markdown** puts a level-three heading and fenced block on the clipboard. Paste them into any Markdown note. Copying leaves the vault unchanged. For example, this widget initially shows up to 12 matching movies.

````markdown
### Greta Gerwig
```library
view media-lens {"medium":"movie","lens":"director:\"Greta Gerwig\"","title":"Greta Gerwig","layout":"posters","limit":12}
```
````

The exported Library block embeds the query in `lens`, so it works on another device with Library enabled even if the saved name is missing. To look up a saved search by name, replace the `lens` field with `"saved":"Directed by Greta Gerwig"`. If the named search is unavailable, Library uses a nonempty `lens` supplied alongside it or shows an unavailable message.

### How this Base matches

![Base Table export with an omitted runtime filter and Copy Markdown disabled](../images/saved-omissions.png)

A Base keeps the folder path at export time. Movies and Games search the folder directly. Books and TV include subfolders. Choose a valid media folder before exporting a Base.

Each word must occur in the stored title or one of the following fields. Different words can match different fields.

| Medium | Other text fields | Filter keys the Base can translate |
| --- | --- | --- |
| Movies | `Director`, `Starring` | `status`, `genre`, `director`, `cast`, `decade`, `year`, `grade`, `playlist`, `download`, `favorite`, `watched` |
| TV | `Created By`, `Network` | `status`, `genre`, `network`, `creator`, `airing`, `seasons`, `grade`, `favorite` |
| Books | `Author` | `status`, `author`, `genre`, `decade`, `year`, `pages`, `playlist`, `favorite`, `reviewed`, `highlights` |
| Games | `Franchise`, `Developer` | `status`, `platform`, `genre`, `mode`, `franchise`, `developer`, `decade`, `year`, `rating`, `length`, `metacritic`, `favorite` |

Expand **How this Base matches** to check the exported comparisons and sort. Text can match part of a value. Links and accents can affect matches. Choices use exact values, checkboxes use stored values and numeric filters compare stored numbers. **Watched** checks movie status alone. Readwise checks for `mapped` in `Readwise Sync Status`. A Base may sort by file creation time or filename in place of Date Added or title.

If a filter cannot be translated, the window lists it. The example omits `-runtime:<120`, so the Base can include films shorter than 120 minutes. Check **Export without the listed filters** to enable **Copy Markdown**. To keep every filter, choose **Library · Posters** or **Library · List**. For example, use one of these layouts to keep a TV or Games playlist filter.

[Search syntax](syntax.md) · [Playlists](../library/playlists.md) · [Bases](../bases/bases.md)
