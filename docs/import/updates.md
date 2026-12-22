# Update info

To check an existing movie, game or book against its catalog, open the note in Obsidian and choose **More** → **Update info…** or run **Library: Update info…** from the command palette. On TV notes, use [Update series or Update season](#update-series-and-update-season).

![Stardew Valley update showing the 2016 release year and check date under Properties only](../images/updates-review.png)

The preview compares saved values with proposed values. An arrow points to the new value. For an empty book property, the preview shows only the proposed value. Each save applies the whole proposal.

| Preview heading | Where the change goes |
| --- | --- |
| **Properties only** | The properties at the top of the Markdown note. If Library can’t verify a matching row in the body, it leaves that row alone and flags it for review. |
| **Properties and Details** | The property and its matching generated row in Details. |
| **Properties and Credits** | The property and a matching game developer or publisher row. |
| **Properties and Box office** | The property and a matching movie budget or gross row. |

**Update** saves a movie or game. **Save** applies a book or TV update. **Cancel** or closing the preview leaves the note alone before saving. If the only change is the check date, **Mark checked** records today. A movie or game already checked today can have no changes left to save.

Library records the date in `Updated` for movies, games and TV, and `Metadata Checked At` for books. The **More** menu shows the month and year for recent checks and the age in whole years after 365 days. **Undo** in the save notice restores the prior version if it still matches the saved edit. If a save fails, reopen the title and check the note before starting a new preview.

## What happens to my writing and layout?

**Update info…** leaves **Quick note**, **Summary**, **Review**, **Notes** and custom writing in place on movies, games and books. It keeps the current section order, even if you have moved sections or changed the template. Library doesn’t copy a new catalog description into the note, even when Summary is missing. After changing a movie match, check that the old Summary still describes the film.

In the note body, Library can update individual cells in generated tables with **Property** and **Value** columns. On a movie, **Details** can show a revised release date, runtime, genres or TMDB rating. **Box office** can show a revised production budget or worldwide gross. The movie’s **Credits** section stays as written, even when the director, writers, cast or companies change in Properties.

A table cell must still match the old property as Library formatted it. For example, if **Runtime** changes from 120 to 135, a matching **Runtime (minutes)** row changes to 135. A cell you edited to read `120 (festival cut)` stays as written. Library skips missing rows and leaves tables it cannot recognize alone.

## Movie and game matches

With a saved ID, select **Check current match** to request details for that ID. To change the match, type a title in **Search TMDB** or **Search IGDB**. Clear the search to return to the current match. Without an ID, Library searches automatically using the title or filename, dropping a final year in parentheses. Select a result by title, year and catalog ID to open the preview.

| Catalog | What can change |
| --- | --- |
| TMDB movies | TMDB and IMDb IDs, release date and year, runtime in minutes, genres, director, up to five writing credits, up to ten cast members, production companies, TMDB rating, production budget and worldwide gross in US dollars |
| IGDB games | IGDB ID, first release date and year, developer, publisher, platforms and genres |

For movies, Library uses TMDB’s primary release date. A year alone never supplies a month or day. A saved release region, type or source protects the movie’s release date and year, even when you change the match.

A game’s **Platforms** lists supported systems. Updating it leaves the chosen `Primary Platform` alone. Existing wiki links protect the whole credit list containing them, including mixed lists of links and text. This applies to movie directors, writers and cast, and game developers and publishers. Empty catalog values leave existing facts in place.

### Change a movie match

![Little Women match review with current and proposed TMDB IDs and retained details](../images/updates-rematch.png)

When replacing a movie ID, compare **Current** with **New match**. Check the retained details and **Also unchanged** before confirming. The filename, title, writing, artwork and viewing history stay with the note. The Little Women (2019) preview proposes replacing the 1994 adaptation’s TMDB ID `9587` with `331482`. The note keeps its US theatrical release date of 25 December 2019.

Select **Keep these details with the new match** to enable **Change match**. If the retained details belong to another movie, choose **Cancel**. A first match without a conflicting earlier ID and a game match use the ordinary **Update** button.

Library refuses a new TMDB, IMDb or IGDB ID already in use by another title in the same folder. Conflicting saved IDs also need review in Properties. If a movie has an IMDb ID, a different TMDB match must supply an IMDb ID for comparison.

## Book editions

Library checks the [saved identifiers](../reference/properties.md#books) before looking up a book on Open Library.

| Saved in the note | Lookup |
| --- | --- |
| Edition key or ISBN | Checks that edition. If the note also identifies a work, the edition must belong to it. |
| Work key alone | Checks the work and its first publication date. **Find edition by ISBN…** lets you match a specific copy. |
| No Open Library identifier or ISBN | **Find this book on Open Library** starts with the title and first author when available. Choose a work or enter an ISBN such as `9780141439518` for an edition. An older Google Books ID alone follows this route. |

Select **Open Library · Work** or **Open Library · Edition** in the preview to inspect the source record.

### Find an edition by ISBN

Open **Update info…** on a book with a saved work and no edition or ISBN. **Find edition by ISBN…** is available even when the preview says **No changes from Open Library**.

![Character Limit work record with Find edition by ISBN and Mark checked](../images/edition-source.png)

1. Choose **Find edition by ISBN…**. In **ISBN-10 or ISBN-13**, enter the number from your copy. Spaces and hyphens are optional.
2. Select the matching **Edition**. Library checks that the ISBN identifies the edition and that the edition belongs to the saved work. Check the publisher, date and page count in the preview.
3. Choose **Save** to apply the changes. **Back to work** returns to the work preview without saving. From there you can try a different ISBN.

The *Character Limit* note has work key `/works/OL37589591W`. ISBN `9781529914696` matches edition `/books/OL50660750M` with 352 pages. At page 70, changing the total from 480 to 352 raises progress from 15% to 20%.

![Character Limit edition preview with 480 to 352 pages, 15% to 20% progress, Back to work and Save](../images/edition-preview.png)

The saved work key and first publication date stay in place. The next **Update info…** checks the edition using the saved ISBN. If the result says **Page count unavailable**, you can still [log pages](../notes/books.md#status-and-progress) or enter the total in `Pages` yourself.

### Book fields in the preview

| Field | Update rule |
| --- | --- |
| **Pages** and **Progress** | A positive page count can replace the total. Library keeps **Current Page** and recalculates an existing automatic percentage for a book with **Reading** status. If the saved page falls outside the new total, check it in Properties before saving. |
| **Publisher** and **Subtitle** | A work or edition can supply a subtitle. Only an edition can supply a publisher or page count. |
| **Release Date** and **Publish Year** | Library distinguishes the work’s first publication from an edition’s release. It accepts `YYYY`, `YYYY-MM` and `YYYY-MM-DD` for book updates. A replacement must have the same meaning and at least as much precision. Library keeps dates attributed to Google Books and leaves an existing date alone when its meaning is unclear. |
| **ISBN 10** and **ISBN 13** | An edition can fill missing identifiers. All available ISBNs must identify the same edition. |
| **Open Library Key** and **Author** | Fill missing values when available. An existing work key stays in place when you check an edition. New author names become wiki links. |

If another note already has that ISBN, **Save** stops and shows the other note’s path. Compare the two copies before editing either note. An ISBN-10 and its ISBN-13 equivalent identify the same edition.

If Open Library cannot verify the edition, compare the ISBNs and source links in Properties with your copy. Correct any mismatch and reopen **Update info…**. To choose a different first match, close the preview without saving and reopen the action. Use **Try again** to repeat a failed request.

## Update series and Update season

On a show, choose **More** → **Update series…** or run **Library: Update series**. On a season, choose **More** → **Update season…** or run **Library: Update season**. Both use the parent show’s `tmdb_id`. Check the show link and season numbers if Library cannot identify a unique guide.

![Update series preview showing a network change and Save](../images/updates-tv.png)

Both actions request the series and regular seasons from TMDB, including specials when the library already has season 0. **Update series** reviews the show and its existing seasons. **Update season** limits the proposed edits to the open season.

| Group | Effect of **Save** |
| --- | --- |
| **New** | A season marked **not added** has no local note. Saving leaves it uncreated. |
| **Changed** | Updates existing notes. The preview lists the first eight changes and gives a count for the rest. Saving applies all of them. |
| **Removed on TMDB** | Keeps local notes missing from the provider’s guide. |

If the only differences are listed under **New** or **Removed on TMDB**, **Save** stays disabled. **Try again** repeats a failed request. **Mark checked** dates the open note when the guide matches.

Show facts include air dates, network, creators, genres, season and episode totals and airing status. Existing titles, show links, covers and banners stay in place. Show and season notes keep their **Quick note** and **Summary** callouts, personal writing and section order.

Within a recognized season guide, Library can append new episodes and update episode titles, TMDB stills, air dates and runtimes. It fills an episode synopsis only when the existing text is `No summary yet.` or `No description.` It keeps other synopses, reviews, grades and watch history. Adding an episode to a guide creates no separate episode note.

## Sync release dates

On the **Movies**, **TV** or **Games** collection page, choose **Sync** → **Sync release dates**. This local operation reads `Release Date` for movies and games or `First Aired` for shows. It leaves the dates themselves untouched and makes no catalog request. The preview lists the selected folder, affected notes and proposed property changes.

Library checks title notes directly in that folder. A TV show can also sit in its own matching subfolder, for example `Dark/Dark.md`. Sync skips seasons, episodes, playlists and notes where `Status` and `status` disagree.

![Release sync preview listing note paths, proposed status and release phase changes and Apply changes](../images/updates-release.png)

| Saved value | Result |
| --- | --- |
| **Upcoming** | **Status** becomes **Backlog**. TV also converts **Want to watch**, **Waiting**, **Unwatched** and **Planning**. |
| **Complete** or **Finished** | **Status** becomes **Completed**. |
| **Completed** or **Abandoned** | **Release Phase** becomes **Released**, regardless of date. |
| Other status with a full `YYYY-MM-DD` date | **Release Phase** becomes **Dated** for a future day or **Released** for today or earlier. |
| Other status without a valid full date | Keeps **Announced** if already set, or sets it for **Upcoming** with an empty date. Otherwise removes `Release Phase`. |

For a game on **Wishlist** with a full release date, applying the sync on or after that date sets **Release Phase** to **Released** and keeps **Wishlist**.

Library uses the new status when setting the phase. For example, **Finished** becomes **Completed** and gets **Released**. If an older tag exactly matches a recognized status that changes, the tag follows it. For example, `Status/Upcoming` becomes `Status/Backlog`. Other tags, including `Status/Personal`, stay in place.

**Apply changes** saves the listed edits. **Cancel** closes the preview. The result counts updated notes and notes needing review separately. A changed or unavailable note can be skipped while other notes save. **Undo** reverses the saved edits in reverse order, provided the files and folder selection still match.

## From Wikipedia

Expand **From Wikipedia** on a movie, show, book or game to read an English Wikipedia extract. A closed row starts no lookup. A note with its own Wikipedia section already has saved text, so the live row stays hidden.

Library checks for an English article URL in `Wikipedia`, `Wikipedia URL`, `wikipedia_url` or `wikipedia`, then in the note body. A direct link takes precedence over a remembered choice. Otherwise Library can resolve a movie or show through TMDB and Wikidata, or a game through IGDB. If needed it searches Wikipedia using the title, year and medium, then the title alone. Wikipedia and Wikidata require no key.

| Control | Effect |
| --- | --- |
| **Choose article…** | Opens possible matches. Type to filter their titles and descriptions. Select one to remember it in Library settings for this note path. |
| **No Wikipedia article** | Hides the row for this note. Use **Undo** in the notice to restore the previous choice. |
| **Show all N paragraphs** / **Show less** | Expands or collapses one block. The initial limit is two paragraphs on mobile or below 600 pixels wide, three otherwise. |
| **Wikipedia options** → **Refresh** | Requests the extract again. Library can cache extracts on this device for up to 365 days. The footer shows the fetch date. |
| **Choose a different article…** | Searches using the filename and opens the match list. Update a direct link in the note if it points to the wrong article. |
| **Open in Wikipedia** | Opens the loaded article externally. Disabled until an article loads. The **Wikipedia** footer link also opens the source. |
| **Try again** | Repeats a failed lookup or full article request. |

### Keep sections in the note

![Little Women Wikipedia chooser with Lead and Production checked and Preview and Keep in note available](../images/updates-wikipedia.png)

**Choose sections…** requests the full article. The initial selection includes the **Lead** when present and recognized production and reception sections. The extract filters headings such as Plot and Episodes, but any article text can contain spoilers.

Select individual headings, **Clear** the selection or use **Select all, including spoilers** (**Select all** on TV shows). **Preview** shows the selected text. Changing a checkbox clears the preview. **Cancel** returns to the extract. **Preview** and **Keep in note** require at least one selection.

**Keep in note** writes a static `## Wikipedia` section after **Details**, or before **Credits** for a TV show. The note needs one unambiguous heading with that name. The saved text includes attribution, the source link and revision when available, the fetch date and the CC BY-SA 4.0 license. The live row disappears. **Undo** removes the insertion if the note still matches.

[Configure catalog services](../setup/services.md) · [Change artwork](artwork.md) · [Review title properties](../reference/properties.md)
