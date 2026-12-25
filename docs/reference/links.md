# Links and title cards

Type `@` followed by at least two characters in an Obsidian note to link a title in your library. To preview an existing link, put the cursor inside it and run **Library: Show card for link under cursor** from the command palette.

![Title suggestions below an @ query showing years, media types and statuses](../images/links-suggest.png)

## Link a title in the editor

Start with a letter or number after `@`. Spaces, apostrophes and hyphens can follow. Library searches the selected collection folders for local titles and credits, including directors, creators, authors, developers and the first three billed cast members. Up to eight results show a cover or media icon, title, year, medium and status. The folder helps distinguish duplicates.

Use **↑** and **↓** to move, **Enter** to link or **Esc** to close. On mobile, tap a match. **No library match** leaves the text alone. The menu skips code, existing links and addresses such as email addresses.

Choosing Dune from the Books folder after typing `@dun` can insert the following wikilink. The text after the vertical bar is the display name.

```markdown
[[Library/Books/Dune.md|Dune]]
```

In Live Preview, a dot beside a recognized link shows its status. Green indicates an active or finished title, blue Queue, orange Backlog or Wishlist, and purple Index. These decorations default to on for desktop and off for mobile. They add nothing to the file.

### Search suggestions in code blocks

In a `library` search block with a medium, type part of a filter in the `lens` value. For example, type `sta` to look for `status:`. **Enter** inserts the selected filter or value in place of that fragment. A number beside a suggestion counts matches. This menu edits the query. For complete examples see [Search syntax](../search/syntax.md).

## Show card for link under cursor

![Movie card with running time, Watched status, grade and Quick note](../images/links-card.png)

Use a double-bracket link that resolves to a title in a selected collection. The note you’re typing in can be anywhere in your vault. An alias or heading in the link still opens the card for the whole title. Desktop shows a popover, mobile a sheet. Select the cover or title to open the note. On desktop, click outside or press **Esc** to dismiss.

The card shows the title’s details and any recorded status, grade, favourite heart, last completion and `Quick Note` text. A download indicator or resume point can appear when the note contains that information. The card is read-only. Open the title to edit it.

## File menu

Right-click the title’s tab, its file in the file explorer or a linked Library tile or row. On touch screens, long-press the item. The menu depends on the note, its folder, current progress and the actions available for that medium.

![Movie tab menu with Quick actions, Log rewatch, Set status and Grade](../images/links-file-menu.png)

| Menu item | Effect |
| --- | --- |
| **Quick actions…** (lightning bolt) | Opens the title’s action sheet. |
| **Log watch…**, **Log rewatch…** or **Log viewing…** | Opens the movie log. **Log viewing…** appears while the watch history is uncertain. |
| **Update progress…** or **Read again…** | Opens reading progress or starts a new reading of a finished book. |
| **Start playing…**, **Log session…** or **Play again…** | Starts a game, adds time to the current playthrough or starts another one. |
| **Log next episode…** | Opens the watch date picker for the next eligible episode of the show. |
| **Mark season watched…**, **Finish season…** | **Mark season watched…** opens dates and grade for an unfinished season. **Finish season…** adds a grade to a completed season that has none. |
| **Mark episode watched**, **Mark episode unwatched**, **Review episode…** | Changes the episode’s watched state or opens the review. From a season, choose the episode to review. |
| **Set status** | Checks the current status. Select an available destination to move the title. |
| **Grade** | Available for finished or already graded titles and watched episodes. Select a letter grade or use **Clear grade** to remove an existing grade. |
| **Favourite** | Toggles the heart immediately. A check marks a favourite. |
| **Quick note…** | Opens the short note editor. |
| **Add to playlist…** | Opens the title if needed and offers playlist choices. |

Select two or more eligible files together. For example, select three titles and choose **Set status for 3 notes**. The submenu contains only choices shared by every selected note. **Wishlist** requires the setting to be on and a selection of eligible books or games. **(mixed media)** marks a selection spanning media. The action is absent when the selection includes an ineligible file or has no shared status. Movies, TV and games in custom folders do not offer this batch action. Only the selected files change. Marking a show complete this way leaves its seasons untouched. Season and episode notes cannot be part of the selection. **Undo** on the notice reverses the group change where the notes still match.

## Catalog URLs and IDs

Right-click a supported web link in a note and choose **Add to Library…** to open Add with the URL filled in. The same title URLs work in `do=add` links. Use the complete HTTP or HTTPS address. Library reads the provider and path, ignores query parameters for these addresses and rejects fragments and nonstandard ports. Use a public title URL without sign-in details.

| Provider | Example title URL | Identity |
| --- | --- | --- |
| TMDB | `https://www.themoviedb.org/movie/603` or `https://www.themoviedb.org/tv/1399` | Movie or series number. A title suffix after the number is optional. |
| IMDb | `https://www.imdb.com/title/tt0133093/` | IMDb ID. Specify movie or TV when needed. |
| Letterboxd | `https://letterboxd.com/film/the-matrix/` | Film slug |
| IGDB | `https://www.igdb.com/games/portal` | Game slug |
| Steam | `https://store.steampowered.com/app/400/Portal/` | App number |
| Goodreads | `https://www.goodreads.com/book/show/234225.Dune` | Book number. Library can read the page and look up its title or ISBN. Choose the matching result. |
| Open Library work | `https://openlibrary.org/works/OL20893680W` | ID ending in `W`. The first publication date applies to the work. |
| Open Library edition | `https://openlibrary.org/books/OL28439584M` | ID ending in `M`. Opens the edition for review. |

When pasting into search or an import that accepts identifiers, Library can also recognize these forms. They do not offer the URL menu action. Recognition identifies the input. Whether a matching title can be retrieved depends on the selected search and available catalog services.

| Pasted value | Interpretation |
| --- | --- |
| `tt0133093` | IMDb ID with at least six digits after `tt` |
| `0-441-17271-7` or `9780441172719` | ISBN-10 or ISBN-13. Spaces and hyphens are optional. ISBN-10 can end in X. |
| `https://books.google.com/books?id=zyTCAlFPjgYC` | In **Add book**, a single `id` can select one matching local note without a key. With a [linked Google Books key](../setup/services.md#books), a new title opens that exact volume for review. Ambiguous links do not start a title search. |
| `https://www.themoviedb.org/tv/1399/season/1/episode/2` | Identifies the parent series. A season URL works too. |

## Obsidian URI actions

Use `obsidian://jack-library` in a shortcut or as a Markdown link destination. Keep `jack-library` unchanged. Set `vault` to the exact vault name to choose a vault. Omit it to let Obsidian route the request. Library must be enabled there. Encode each parameter value separately, including spaces as `%20`, slashes as `%2F` and embedded ampersands as `%26`. Supply each parameter once and omit empty options.

```markdown
[Find Dune](obsidian://jack-library?vault=Bookshelf&do=search&q=Dune)
[Movie queue](obsidian://jack-library?vault=Bookshelf&do=hub&hub=movie&section=queue)
[Open Dune](obsidian://jack-library?vault=Bookshelf&do=open&file=Library%2FBooks%2FDune.md)
[Add a movie](obsidian://jack-library?vault=Bookshelf&do=add&medium=movie&status=Queue&url=https%3A%2F%2Fwww.themoviedb.org%2Fmovie%2F603)
[Review a book edition](obsidian://jack-library?vault=Bookshelf&do=add&medium=book&status=Queue&url=https%3A%2F%2Fopenlibrary.org%2Fbooks%2FOL28439584M)
```

| `do` | Additional parameters | Result |
| --- | --- | --- |
| `now` | None | Opens Now. |
| `search` | `q`, 1–200 characters | Opens Search with the query filled in. |
| `hub` | `hub` and `section` from the table below | Opens a collection at a section. |
| `add` | `url`, optionally `medium` and `status` | Opens Add for review. Catalog lookup may contact a service. |
| `open` | `file` | Opens the title in a tab. |
| `quick` | `file` | Opens Quick actions. |
| `actions` | `file` | Opens the note and its page actions menu. |
| `rate` or `status` | `file` | Opens the note’s Grade or Status control when available. Choose the value there. |
| `log` | Optional `file` | Opens the title’s logging flow. Omit the file for **Library: Log…** and choose a title. |

Use a vault-relative `file` ending in `.md`, with forward slashes, no leading slash and no `.` or `..` segments. Use the actual filename, including any year. Obsidian reserves `path` for filesystem routing. File actions require a recognized title in a selected collection. **Page actions**, **Grade** and **Status** links also need the matching header controls to be visible. If **Plain view for media notes** is on or **Automatic headers and widgets** is off, use the [note commands](commands.md#note-actions) available in the palette.

For `add`, use `movie`, `tv`, `book` or `game` for `medium`. It must agree with the URL when the provider identifies the medium. All four collections accept `Index`, `Queue` and `Backlog` for `status`. Only movies and TV also accept `Completed`. To add a book or game to Wishlist, turn on **Wishlist for books and games** under **Settings → Library → Collections**, omit `status` and select **Wishlist** in the form. Review the result and finish adding the title in Library.

### Collection section keys

Links with `do=hub` work even when [Collection section commands](settings.md#collection-section-commands) is off. Use the stored key even when the heading reads differently. For example, `completed` opens Watched in Movies and `lenses` opens Search. Use an existing Library collection page with the [matching heading](commands.md#collection-sections). The `find` key jumps to the optional `## Find` heading. A section link leaves the page unchanged.

For Books or Games, `wishlist` targets an existing `## Wishlist` heading even when the Wishlist setting is off. If the page has no such heading, open a filtered search with `do=search`.

```markdown
[Books on Wishlist](obsidian://jack-library?do=hub&hub=book&section=wishlist)
[Games on Wishlist](obsidian://jack-library?do=search&q=kind%3Agame%20status%3AWishlist)
```

| `hub` | `section` |
| --- | --- |
| All four (`movie`, `tv`, `book`, `game`) | `find`, `queue`, `backlog`, `index`, `upcoming`, `completed`, `favorites`, `lenses` |
| `movie` also accepts | `playlists`, `finished-playlists` |
| `tv` also accepts | `watching`, `collections` (Playlists), `finished-collections` (Finished playlists) |
| `book` also accepts | `reading`, `wishlist`, `playlists` |
| `game` also accepts | `in-progress` (Playing), `wishlist`, `playlists`, `finished-playlists` |

## Calling commands from another plugin

Once Library is ready, `globalThis.JackLibrary.api.v1.commands.run(id)` accepts one command ID and returns a promise. Use it to open a single-title Add form or jump to a collection section. Section IDs also work when **Collection section commands** is off. Pass the ID alone or prefix it with `jack-library:`. File paths and extra arguments are rejected.

| Action | Accepted ID |
| --- | --- |
| Open Add | `add-media`, `add-movie`, `add-tv`, `add-book`, `add-game` |
| Open Add movie with a destination | `add-movie-to-queue`, `add-movie-to-backlog`, `add-movie-to-index`, `add-movie-to-completed` |
| Open Add TV with a destination | `add-show-to-watching`, `add-show-to-queue`, `add-show-to-backlog`, `add-show-to-index`, `add-show-to-completed` |
| Open a collection section | Combine `hub-`, the collection key, a hyphen and the section key from the table above. For example, `hub-movie-queue` opens the movie queue. Use `hub-book-wishlist` or `hub-game-wishlist` for a Wishlist heading. |

Use [Obsidian URI actions](#obsidian-uri-actions) for search, Now or a specific title. **Add from a list…** is available in the [command palette](commands.md#add).

## Optional integrations

In **Settings → Library**, expand **Header links** and use **Show links for** to select a collection. Movie links include TMDB, Letterboxd, IMDb, Wikipedia, Rotten Tomatoes and Metacritic. TV uses the same list except Letterboxd. Books offer Open Library, Goodreads and Wikipedia. Games offer Metacritic, IGDB and Wikipedia. Metacritic starts off for Movies and TV. Links appear when a destination is available. **Link style** switches between **Text** and **Icons** for all collections. **Quick note** keeps its label. These switches only change the header. To link a catalog key, use [catalog services](../setup/services.md).

The **Open Library** header link uses the saved edition ID, then the work ID, then a valid ISBN. Otherwise it searches by title and available year. If a note holds a work ID and an ISBN, the header opens the work. To inspect the edition, choose [Update info…](../import/updates.md#book-editions) and select **Open Library · Edition**.

[Set up catalog services](../setup/services.md) · [Add titles](../import/add.md) · [Look up commands](commands.md)
