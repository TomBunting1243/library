# Checkup

Run **Library: Checkup** from Obsidian’s command palette to find inconsistent grades, possible duplicates and missing artwork. You can also choose **Open** beside **Checkup** in **Settings → Library → Collections**. The command appears once Library has indexed the collection.

![Checkup with one finding each for Possible duplicates, Missing poster and Missing banner](../images/checkup-list.png)

Choose a row or focus it and press Enter or Space. Each number counts findings. For example, three notes in one duplicate group count as one finding. Checks with no findings disappear.

## What each check looks for

Checkup examines recognized titles in your selected Movies, TV, Books and Games folders, including custom folders and Markdown-only notes. Opening it leaves your notes unchanged. A folder with the same name as a title can sit beside its note. Collection index pages and playlists are outside these checks.

| Result | What it means |
| --- | --- |
| **No titles to check** | Library found no eligible titles. Check the [folder selection and preview](../setup/folders.md#choose-a-folder), then check the notes’ `Type` properties. |
| **Couldn’t check** followed by a path | The selected folder couldn’t be checked. Other folders can still show findings. Reconnect the folder, save and reopen Checkup. |
| **Couldn’t run this check.** | Close and reopen Checkup. Results for the other rules can still appear. |
| **All clear** | Library checked titles and found no outstanding findings or dismissals among them. |
| **Nothing needs attention** | There are no open findings. **Review** shows findings you dismissed. |

An unassigned collection produces no warning. If you upgraded without choosing folders, Library checks existing standard folders and skips missing ones. Once you explicitly select a folder, a missing path produces a warning.

### Checks and available repairs

| Check | What qualifies | Available action |
| --- | --- | --- |
| **Unrecognized rating** | A nonempty `Rating` outside the letter grades on a Movie, TV show, TV season, Book or Game. Text such as `unrated` qualifies too. | Replace or remove the value. |
| **Unfinished titles with grades** | A Movie, TV show, Book or Game with a letter grade and `Status` set to `Index`, `Queue` or `Backlog`. | Remove the grade or record completion. |
| **Possible duplicates** | Movies, TV shows, Books or Games of the same kind with a matching identifier or title key. | Compare the notes, then keep both or remove redundant copies. |
| **Missing poster** | A Movie, TV show or Book with both `display_cover` and `Cover` empty or absent. | **Find poster…** opens the artwork chooser. |
| **Missing banner** | A Movie with both `display_banner` and `Banner` empty or absent. | **Find banner…** opens the artwork chooser. |

### When Checkup offers Open note

For Movies, TV and Games outside `Library/`, Checkup reports grade, completion and artwork findings with **Open the note to fix this issue manually.** Choose **Open note** to open the displayed path in a tab. Make the correction in Obsidian, then reopen Checkup to verify it. **Skip** leaves the finding for another pass. **Not a problem** dismisses it. Books can use the repair controls in a selected custom Books folder. Duplicate comparison has [separate safeguards](#duplicates) in all four collections.

### Missing artwork

Checkup reads the properties in the table. A path to a missing image can still count as a picture. **Find poster…** and **Find banner…** look up Movie or TV artwork using the title’s `tmdb_id` and a linked TMDB key. For a Book, Library checks Open Library for a saved work or edition when available and can search by title and author. Book lookup needs no key.

Check **Save in** before choosing an image. **Use this poster** or **Use this banner** saves it in an `Artwork` subfolder beside the note and updates `display_cover` or `display_banner`. **Cancel** closes the chooser without saving. See [Artwork](../import/artwork.md) for sources and file handling.

## Where do playlist warnings appear?

Open the playlist itself to check its source. **All clear** in Checkup covers the checks above. A playlist can still show a warning in place of its controls.

| Playlist message | What to check |
| --- | --- |
| **This playlist uses…** | In [Media folders](../setup/folders.md#playlist-folders), select the original title folder named in the message, save and reopen the list. On a phone the message names the original folder. Desktop also shows the replacement when one is selected. |
| **Library can’t verify this playlist’s source.** | Compare [playlist properties](../reference/properties.md#playlist-properties) with the embedded Base. Check the medium and exact folder path. Changing only `Playlist Source Folder` can leave conflicting filters. |
| A title is outside the folder | Open the named title and check its `Playlists` link, type and location. A book can be in a subfolder. A game must be directly inside the selected Games folder. |
| **The collection changed. Reopen the playlist and try again.** | Close the old picker and reopen the list after saving the folder selection. Check membership and order before repeating the action. |

When **Add titles…** adds a book or game, Library updates the title’s `Playlists` links and the playlist’s `## Items` order. If the folder changes between those edits, Library tries to restore the original membership. **Undo** after a successful addition can restore both unchanged files even after switching folders. If recovery is uncertain, inspect both files before retrying. For a playlist created from search, check the new playlist and every reviewed title if Library reports **Could not confirm recovery**. [Review recent changes and Undo](undo.md).

## Grades and completion dates

**Grade** starts at **No grade**. Choose **Clear rating** to remove the existing `Rating`, or select **A+**, **A**, **A−**, **B+**, **B**, **B−**, **C+**, **C**, **C−**, **D+**, **D**, **D−** or **F** and choose **Save grade**. For example, replacing `8` with **B+** writes `Rating: B+`. Library leaves the conversion to you.

For an unfinished title, **Clear grade** removes `Rating` and leaves the status alone. **Mark finished** keeps the grade, changes `Status` to `Completed` and clears `Queue Position` and `Backlog Position`. An existing lowercase `status` follows the change. If the two properties disagree, resolve the conflict in the note first. Only a tag matching the old status changes. For example, moving from `Queue` changes `Status/Queue` to `Status/Completed` and leaves `Status/Personal` alone.

An existing `Date Completed` stays in place. When it’s missing, **Finished** offers these choices.

| Choice | Result |
| --- | --- |
| **Don’t remember** (default) | Leaves the completion date unset. |
| **On a day** | Choose **Date** to record a day such as `2026-05-16`. |
| **In a month** | Choose **Month** to record only `2026-05`. |

The **Unfinished titles with grades** screen has no **Skip** button when it offers **Mark finished**. Close the sheet to leave the finding unchanged.

**Mark finished** requires a valid selection no later than today. If an existing date prevents completion, correct the property in the note and reopen Checkup.

## Duplicates

![Two protected Little Women notes, each with a grade and nine words of writing](../images/checkup-duplicates.png)

Library compares notes of the same kind. Title comparisons ignore case, quotation marks and differences in punctuation between words.

- **Movies, TV shows and Games** can match by a shared identifier such as `tmdb_id` or `IGDB ID`, or by title and year. Two missing years can match. A trailing year in parentheses can supply the year.
- **Books** can match by Open Library edition, equivalent ISBNs, Open Library work or a saved Google Books ID. Library also compares titles and the part before a subtitle separator, without requiring a year or author.

A shared title or work cannot join books with conflicting edition IDs or ISBNs. Malformed identifiers can keep a book out of the comparison. Check the [book properties](../reference/properties.md#books) and page counts before choosing a copy.

Select a file path to open that note in a tab. Compare **Status**, **Grade** and **Finished** alongside these counts.

| Count | Meaning |
| --- | --- |
| **Word count** | Words in recognized review, notes and quick note text. Other sections can contain writing even when this reads zero. |
| **Highlight lines** | Nonempty lines under highlight headings. A single passage can span several lines. |
| **Incoming links** | Incoming links Obsidian has resolved to that file. |

### Why is Keep this note… missing?

If you see **Another note has writing, highlights or a grade** or **Another note has details to keep**, Library can’t safely remove the other copy. Open both paths and compare the text and properties yourself. **Skip** leaves the group intact.

For **Keep this note…** to appear, every other note needs a blank body, a `Type` of `Movie`, `TV`, `TV Show`, `Book` or `Game` and a nonempty `Title`. The only additional properties allowed are `Year`, `Status`, `Rating`, `tmdb_id`, `IGDB ID`, `Google Books ID` and `ISBN 13`. Each property must have a single nonempty text or number value and its line must match a line in the kept note exactly. Even a comment or different quoting can prevent removal.

### Keep a copy and redirect links

1. Choose **Keep this note…** on the file to retain. Library checks the incoming links before offering removal.
2. Check the path after **Keep** and the path marked for Trash. Review the link count and every path labeled **Update links in**. These files will change too.
3. Choose **Move to Trash** for each redundant copy. **Cancel** on any prompt stops the entire group, even if you already confirmed an earlier copy.

After the last confirmation, Library checks the notes and links again, redirects supported links and moves the redundant copies to Trash through Obsidian. It preserves link labels and heading or block targets. It doesn’t combine note bodies.

**Other notes link to this title. Update those links before removing the duplicate.** A journal, a playlist or a title outside the selected folders can block cleanup. For Books, only links from other recognized Books in the selected Books folder qualify. For Movies, TV and Games, the linking note must itself be a recognized Movie, TV title or Game in a selected collection with an explicit type. A folder location alone is insufficient.

Open the named linking note and decide whether its link should point to the kept copy. Check links in properties and embeds as well as ordinary text. If a link needs to stay as written, keep both copies. If you edit links, let Obsidian update them and reopen Checkup. Library can also stop when it cannot identify an exact link in a property or when a note changes during review. If **The notes or their links changed** appears, reopen Checkup and review the updated paths before confirming again.

If cleanup or Undo stops after changes begin, [check the original paths, links and Trash](undo.md#recover-a-duplicate-cleanup) before retrying.

## Skip, dismiss or bring back a finding

![Little Women in Marked not a problem, with Bring back and Skip available](../images/checkup-review.png)

| Control | Effect |
| --- | --- |
| **Skip** | Advances for this pass. Reopen the check to see unresolved items again. |
| **Not a problem** | Saves a dismissal by check and note path in Library settings. For duplicates it marks the group. A group with any marked member stays hidden. |
| **Review** | The button below the counts opens **Marked not a problem**. **Bring back** clears the dismissal so the check can report the issue again. **Skip** keeps it dismissed. |
| **Done** | Closes the queue at **End of list**. Skipped findings can remain on the main screen. |
