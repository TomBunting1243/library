# Playlists

A playlist keeps an ordered set of titles from one medium. Open **Playlists** on the collection index if that section is available. From anywhere, use **Library: Browse saved searches and playlists** to find playlists across libraries.

![A TV playlist showing progress, the next show and the All shows table](../images/playlists-overview.png)

## New playlist

Choose **New** → **New playlist** on the index. Enter an unused filename without the `.md` extension. Check **Saves to** for the destination and the folder that supplies the titles. **Cancel** closes a blank form. The create button saves the note, opens it and starts the picker. Closing the picker leaves the playlist in place.

![TV playlist name and Create & add shows](../images/playlists-create.png)

| Index | Create button | Where the note goes |
| --- | --- | --- |
| Movies | **Create & add movies** | `Playlists` inside the selected Movies folder, normally `Library/Movies/Playlists` |
| TV | **Create & add shows** | `Playlists` inside the selected TV folder, normally `Library/TV/Playlists` |
| Books | **Create & add books** | `Playlists` inside the selected Books folder, normally `Library/Books/Playlists` |
| Games | **Create & add games** | `Playlists` inside the selected Games folder, normally `Library/Video Games/Playlists` |

For example, if Books uses `Reading`, creating **Earthsea** saves `Reading/Playlists/Earthsea.md`. The playlist records `Media Type: Book` and `Playlist Source Folder: Reading`. Its embedded Base looks for books in that folder. The same rules apply when you create a playlist from search. A standalone note marked `Type: Playlist` elsewhere in the vault has no playlist editing controls. Use **New playlist** to create one in the selected folder.

### Reconnect a playlist

Changing a collection’s folder leaves existing playlists, title links, written order and Base filters untouched. If you switch Books from `Reading` to `Reconnected`, the Earthsea playlist can show a folder warning in place of counts and actions. The desktop warning names both folders. On a phone, the shorter message names the original folder to select again. You can still read the note. If it disappears from **Saved items**, open it by its original path.

To edit Earthsea again, open **Settings → Library → Collections → Media folders → Choose folders…**. Choose **Change** beside **Books** (or **Reconnect** if the folder is unavailable), select `Reading` and choose **Save folders**. The original members and controls return. To keep using `Reconnected`, create a separate playlist there.

Older book and game playlists can stay in `Library/Books/Playlists` or `Library/Video Games/Playlists`. Library can recognize the original title folder from a generated Base. Select that folder to keep editing the playlist in place. If Library can’t verify the source, check **Media Type**, **Playlist Source Folder** if present and the Base filters. If the warning names a title outside the folder, check that title’s **Playlists** links.

## Add titles from the playlist

**Add titles…** or **Add shows…** is the main button on an empty playlist. After the first addition, look beside **Follow**. Selecting a local title adds a link in its `Playlists` property and appends it to the order under `## Items`. Use **Undo** in the notice to reverse the addition.

### Movies, books and games

In the **Add to** picker, type part of a title. A search shows up to 20 local filename matches. Starting at two characters, Library also sends the search to the medium’s catalog after a short pause. Up to ten catalog results appear below the local matches. The first catalog result shows its source. Use the arrow keys to highlight a title and press Enter to choose it. Selecting a new catalog title opens its Add window for review.

| Source label | Result |
| --- | --- |
| **From TMDB** | Movies with release years. Library skips known movie IDs. |
| **From Open Library** | Search by title for a **Work** or by ISBN for an **Edition**. You can also paste an Open Library work or edition link. Check the author and year when supplied. |
| **From IGDB** | Games with release years and platforms. Library skips known game IDs. |

Enter `Character Limit` to find the work. Enter `9781529914696` to look up a particular edition of the same title. Check the label beside the year before choosing **Add**.

![The book playlist picker shows Character Limit by Kate Conger as a 2024 work](../images/playlist-books.png)

![ISBN 9781529914696 returns the 2024 edition of Character Limit with an Add button](../images/playlist-isbn.png)

For Books, **In Library** with **Add** links the matching local note. If **Add** is absent, check the local matches and their ISBNs. **Already on this playlist** identifies an existing member. An older Google Books link can find a single local match. To look up a new book, use a title, ISBN or Open Library link.

For a new title, select **Add** to review the catalog result in the Add window. Completing Add creates a library note and links it to the playlist. **Undo** in the playlist notice removes the membership. The new book stays in your library. [Add from a list](../import/lists.md#save-and-retry) offers a separate Undo for the entire import.

If you see **Couldn’t reach Open Library. Try again.** or **Can't search right now**, you can still choose a local title. To retry a book lookup, change the search text and enter it again.

### TV shows

![Add shows from your TV library with note paths and Skip](../images/playlists-shows.png)

**Add shows…** searches whole shows already in the selected TV folder. Type part of a filename and check the path under each result. Choose **Skip** immediately after creation to leave the playlist empty. When you reopen the picker, **Close** leaves the current members unchanged. **No matching shows** means the current text found nothing. **No more shows to add** means there are no eligible shows left. To include a new show, add it to TV first. Seasons and episodes cannot join this playlist. The header counts the shows currently linked to the playlist. An older playlist’s `Shows Count` property can differ from this total. Library leaves that property unchanged.

## Add from a title note

If a movie or game in a custom folder has no **Playlist** button, open the playlist and choose **Add titles…**.

In **Quick actions**, select **Add to playlist…**. You can also choose **Playlist** in the title header or run **Library: Add to playlist…** on the active note. For TV, open the whole show. Seasons and episodes can’t join a playlist.

- **Existing playlist.** Choose a name to link the title. The picker excludes playlists the title already belongs to. Adding a link leaves the written order in the playlist unchanged. To place the title last, add it from the playlist itself.
- **New playlist…** opens a form with the current title. If no playlist is available to add it to, the form opens directly. When you search the picker, matching playlists appear first. Select **New playlist…** to use the search text as an editable name.

![Add to playlist with New playlist and an existing movie playlist](../images/playlists-title-picker.png)

Enter **Playlist name** and check the title and **Saves to** path. **Create playlist** creates the note, puts the title first under `Items` and adds a link to the title’s `Playlists` property. **Cancel** leaves both notes alone. The success notice offers **Undo** for both changes together.

![Create playlist with a movie title, name and destination](../images/playlists-create-from-title.png)

In **Quick actions**, a switch appears for each playlist the title belongs to. Turn a switch off to remove the title. In the header, open **Playlist** and select a checked name to remove it, or choose **Add to playlist…** to add it to another playlist. If a playlist in a custom folder is missing from the picker, open that playlist and choose **Add titles…** or **Add shows…**.

## Create from search or pasted text

On a collection index, open **Search movies**, **Search TV shows**, **Search books** or **Search games**. Set the filters and sort order, then choose [Save or export…](../search/saved.md) → **Create playlist…**. The playlist copies the matches in result order once. Later changes to the search leave the playlist unchanged. In **Saved items**, open a search and use **Filter titles** before **Create playlist…** to capture a subset. The review includes matches beyond the visible page.

For pasted text, choose **New** → **Add from a list…**. Paste one title per line, optionally with its year in parentheses. Where available, **Playlist** defaults to **None**. Choose a destination or **New playlist…** and enter **Playlist name**. Review the checked rows, including existing notes marked **In library · add to playlist**, before choosing **Add** with the count and playlist name.

| Pasted list | Playlist options |
| --- | --- |
| Movies or Books in the default folder | Create a playlist in pasted order or append selected titles to an existing one. |
| Movies in a custom folder | Eligible existing playlists only. This adds membership and leaves the written order alone. |
| Books in a custom folder, Games or TV | Import the titles first, then add them from a playlist or search. |

## Playlist header

| Control | Action |
| --- | --- |
| **Follow** / **Following** | Include the playlist in **Continue** on Library Home when it has a next title. Choose **Following** to stop. Library stores the choice in plugin settings by playlist path. |
| **Next:** followed by a title | Opens quick actions for the first unfinished title in order, skipping abandoned titles. Select the row itself to open its note. |
| **See all** / **Show less** | Expand or collapse a list longer than 30 titles. The collapsed range starts up to two rows before **Next** when possible. |
| **More** (•••) | Open the available order, note, completion and copy actions. |

The header counts titles with `Status` set to `Completed`. A TV show counts once when the show itself is marked complete. Books also count `Read`. When every unfinished movie has a usable runtime, the header estimates the total time left in minutes or rounded hours. Completed rows show a check and a grade when available.

### More

![Movie playlist menu with Release order, Watch order, A to Z, Note, completion and both copy actions](../images/playlists-menu.png)

Order options appear for editable playlists with at least two members. Selecting one rewrites the full order under `## Items`, including rows outside the collapsed range. The checkmark identifies a matching order. **Manual order** means the rows match none of the presets.

| Action | Effect |
| --- | --- |
| **Release order** | Earliest release first. Uses `Release Date`, then `Year`, `Publish Year` or `Release Year`. Undated titles come last. |
| **Watch order**, **Read order** or **Play order** | Earliest completion first. Library uses the first field with valid dates among `Date Completed`, `Date-Completed`, `Date Finished` and `Finished`. Titles without dates follow in release order. |
| **A to Z** | Sorts by title, ignoring initial A, An or The. |
| **Note** | Opens the playlist’s Quick note. Select **Save** to change the text on the playlist without editing a member. |
| **Mark playlist complete** / **Mark playlist not complete** | Sets `Playlist Completed` and records today in `Playlist Completed Date`. Marking it incomplete clears the date. Each member keeps its own status. Movies, TV and Games support a **Finished playlists** section on indexes that include one. |
| **Copy as list** | Copies verified members in display order, one per line, with a year when known. |
| **Copy with grades** | Appends a grade where available, as in `Little Women (2019) · A`. Disabled if no member has a letter grade. |

Copy commands require at least one verified member. If membership, order or copied details change while the menu is open, reopen it before copying. **Try again** retries a failed clipboard write.

The same controls work in the default or a selected custom folder when Library can verify the playlist and its source. An empty playlist still offers **Note** and **Mark playlist complete**. With one title, you can remove it or copy the list. More than one title adds the order choices. If the playlist changes while the menu is open, check the new order and reopen the menu.

### Move or remove a member

![Move to top, Move up and Remove from playlist on the last movie](../images/playlists-move.png)

Drag the grip beside a title, or select it to open **Actions for** that title. **Move to top**, **Move up** and **Move down** appear where the position allows. **Remove from playlist** removes the membership link and keeps the title note. A previous order link can remain under **Items**. Use **Undo** in the notice to reverse a change. If Library reports that it could not confirm a write, check both notes before retrying.

## Membership and Base views

The title note identifies its playlists with links in Properties. For example, this puts the movie in the playlist at `Films/Playlists/Directors.md`.

```yaml
Playlists:
  - "[[Films/Playlists/Directors]]"
```

A link in prose or a numbered row in the playlist alone does not add a member. To check membership in Search, use the [playlist filter](../search/syntax.md#playlist-names). Library reads the ordered links under `## Items` first, then older `Playlist Order - <playlist filename without extension>` values, then year and title. Keep one plain note link per list item. Ambiguous, duplicate or unresolved links can prevent a reorder.

New playlists include an embedded Base. Its tabs filter the member notes independently of the header’s order.

| Medium | Views |
| --- | --- |
| Movies | **Unfinished** and **Watched** split on `Completed`. |
| TV | **All shows** includes queued shows. **Watching** and **Finished** select `Watching` and `Completed` respectively. |
| Books | **To Read** and **Read** split on `Completed` or `Read`. |
| Games | **In progress** selects `In Progress`, **Finished** selects `Completed` and **Unfinished** shows the rest. |

[Create a playlist from search](../search/saved.md) · [Import a list](../import/lists.md) · [Collections](collections.md)
