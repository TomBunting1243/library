# Add from a list

Use **Library: Add from a list…** in Obsidian’s command palette to look up several titles, review the matches and save the checked rows together. You can also choose **Add from a list…** on a collection page or paste several lines into the corresponding Add search box.

![Movies selected with three numbered titles and Find 3 titles](../images/lists-paste.png)

## One title per line

**Collection** applies to every line. The command starts on **Movies**. A collection page or Add search starts with its own collection. Split mixed lists into separate searches.

| Collection | What to paste | Where Library looks after checking the vault |
| --- | --- | --- |
| **Movies** | Title, TMDB movie URL, IMDb title URL or ID such as `tt0113277` | TMDB |
| **TV** | Show title, TMDB series, season or episode URL, IMDb title URL or ID | TMDB. A TMDB season or episode link identifies the whole series. |
| **Books** | Title, ISBN-10, ISBN-13 or Open Library work or edition URL | Open Library. Titles return works. An ISBN looks for a specific edition. |
| **Games** | Game title | IGDB |

Use [Add media](add.md) for individual Letterboxd, Goodreads, IGDB and Steam links. The list search cannot resolve those URLs. Paste a supported URL or identifier on its own line.

Library ignores blank lines and strips bullets, checkboxes, numbering and a trailing grade from copied titles. For a wikilink it uses the alias if present, otherwise the final part of the target. A trailing year from 1800 to 2099 can follow a space, comma or dash, or appear in parentheses.

`1. Heat (1995) · B+` searches for `Heat` with 1995 as the year. The grade stays out of the note.

For **Books**, this list checks a title with its first publication year and a specific edition by ISBN.

```text
Piranesi (2020)
9780441172719
```

Use the ISBN or an edition link when page count matters. An older Google Books link can identify an existing note locally. To import a new book, replace that link with a title, ISBN or [Open Library link](../reference/links.md#catalog-urls-and-ids).

**Find 3 titles** starts a lookup for three entries. The number changes with the input. Above 50 entries the button reads **Find first 50 of …**. Library holds later lines for the next batch. Find makes no note changes.

For Books, allow time for [Open Library lookups](../setup/services.md#books). Library starts at most one catalog request per second. A 50-line list with 50 uncached lookups takes about a minute. Edition checks and retries can take longer.

## Review the matches

![Unscripted checked with Queue status, no playlist and Change match available](../images/lists-selected.png)

The heading counts selected rows, titles already in the library and choices still open. Library compares titles without case, accents, punctuation or spacing. When you supply a year, an automatic title match can differ by one year in either direction.

| Row | Action |
| --- | --- |
| **Finding…** | Wait for lookup to finish. **Back** stops the review and returns to the text. |
| **Add** | A single matching result starts checked. Click the row to exclude it or include it again. |
| **Choose match…** | Search the candidates by title, year or details. For Books, the picker keeps up to ten results in Open Library order and marks **Search match**. Other searches narrow the choices. |
| **Chosen** | Use **Change match…** to reopen the choices. **None of these** leaves the row unselected and available to choose again. Escape closes the choices without replacing the previous choice. |
| **In library** | Usually skipped. Selecting a playlist checks eligible existing titles for membership. For TV you can check an existing series with a TMDB ID to import it at the selected status. |
| **Already on …** or **Already in this list** | Library skips a playlist member or a repeated input, file or catalog match. |
| **No match** | Use **Back** to correct the title or identifier. |
| **Check conflicting book identities in your library.** | Compare the ISBNs and Open Library keys in the matching notes before importing the book. |
| **Not checked** | A lookup failed or stopped early. Choose **Try again** to retry those rows. You can also use **Back** and run **Find** with the same text. |

Check **Work** or **Edition** beside a book match. An ISBN lookup needs an edition with a matching ISBN. If Open Library cannot verify it, use **Back** to correct the number or try an edition link.

## Status and playlist

**Status** starts at **Index** for each new review. **Backlog** and **Queue** are available for every medium. **Queue** assigns positions. TV also offers **Watching**. For Books and Games, turn on [Wishlist for books and games](../reference/settings.md#collections) to include **Wishlist**. The status applies to all new notes in the batch. If you turn off Wishlist during review, choose another status or turn it back on before saving. To record a finish or a grade, open the saved title. **Back** followed by **Find** with the same text keeps your choices. Changing the text or collection starts a new review.

**Playlist** starts at **None**. With the default Movies or Books folder, choose a playlist or **New playlist…** and enter a **Playlist name**. Check the **Saves to** path before creating a playlist. A new playlist goes in the collection’s `Playlists` subfolder. A custom Movies folder offers only eligible existing playlists. Adding links there keeps the playlist’s current order. With a custom Books folder, TV or Games, the list has no playlist selector.

Changing the playlist recalculates which existing titles to include. Uncheck any you want to leave out. Existing movies and books keep their status when added to a playlist. New notes use the selected status in the configured collection folder.

## Save and retry

**Add 3** or **Add 3 to …** saves the checked rows. The button waits for lookup to finish, at least one selection and a name for any new playlist. Resolve any **Choose match…** rows you want before saving. Titles you deselected or left unmatched, undecided or in conflict drop out after a successful save.

![Press Reset is first to retry, with Undo available for the saved book](../images/lists-partial.png)

For Movies, Books and Games, **Couldn’t get details** means the detail request failed. Library unchecks that row. If nothing is ready, the review stays open. Otherwise Library can save the ready titles and put failed or **Not checked** lines above the next batch. Check the saved count, then run **Find** again and select the destination for the remaining titles.

TV saves the selected series together. If the import fails, Library tries to reverse the batch. Check any recovery notice before trying again. If the folder or playlist changed during review, reopen the list against the current files.

**Undo** in the result notice reverses the saved batch, including playlist membership and any unmodified notes the import created. If a file has changed since the import, check the notice before retrying. Closing a draft offers **Keep editing** or **Discard changes**. Discarding the remaining text leaves earlier saves in place.

[Manage playlists](../library/playlists.md) · [Undo a change](../help/undo.md)
