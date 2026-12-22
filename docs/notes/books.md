# Books

Open the Obsidian command palette, run **Library: Open Books** and select a title to record pages, finish a read or save a passage. Select **Reading** in the Books collection to see books currently in progress. With a book open, **Library: Page actions…** lists actions for that note, including when the header is hidden.

![Character Limit at page 139 of 480, with section links and Update progress](../images/books-reading-header.png)

The header shows the author, publication information and page count when available. **Reading log**, **Highlights** and **Notes** jump to sections present in the note. **Quick note** edits the short note near the top of the page.

Library searches Open Library anonymously. A work can have several editions with different page counts. If the note has a work key but no edition or ISBN, choose **Update info…** → [Find edition by ISBN…](../import/updates.md#find-an-edition-by-isbn) to look up your copy. If an edition or ISBN is already saved, **Update info…** checks it directly.

## Status and progress

Select the status in the header or run **Library: Set status…**. The check mark identifies the current status. For a quick change, open **Library: Quick actions…** and choose **Status**. A change can open a form to record a finish.

**Settings → Library → Collections → Wishlist for books and games** is off by default. Turn it on to add **Wishlist** to the choices for both collections. Turning it off keeps existing entries. You can still find them with `kind:book status:Wishlist`, update a book’s progress or move it to another status.

![Book status choices in Quick actions with Wishlist enabled](../images/wishlist-book-enabled.png)

| Status | Effect |
| --- | --- |
| **Queue** | Puts the book in reading order. A new queue entry gets a `Queue Position`. |
| **Backlog** | Sets aside a book you already have for later, keeping existing progress. |
| **Wishlist** | Records a book you want to get. Moving it here keeps your reading history. |
| **Index** | Keeps the book in the collection outside the active reading lists. |
| **Reading** | Starts or resumes reading. On a finished book with a recorded finish, Library preserves the previous read, sets **Started** to today and resets the page and percentage to zero. |
| **Finished** | Records a first finish or completes a reread in progress. Restoring a shelved book with an existing finish can reuse that record. The saved status is `Completed`. |

Select **Update progress…** or run **Library: Update progress…** on an unfinished book.

![Draft progress for Character Limit at page 178 of 480, with a start date and reading-log note](../images/books-progress-sheet.png)

| Field | Value saved by **Save** |
| --- | --- |
| **Current page** | Starts at `Current Page` or 0. Enter a whole number from 0 through `Pages`. With no total, any nonnegative whole page is valid and Library removes the percentage. |
| **Started** | Shows the recorded start when valid. Choose today or an earlier date to set `Date Started`. Clear the field to remove the start. Leaving the field untouched preserves it. |
| **Note** | Optional text for this entry. The reading log uses today’s date even if you change **Started**. |

With *Character Limit* set to 480 pages, entering `178` shows 37% and 302 pages to go. The percentage rounds to the nearest whole number and stays below 100 until the final page.

With no total, you can log pages now. To see a percentage, use **Edit properties** to set `Pages` or match an edition with a page count. Reopen **Update progress…** to check the calculation.

**Save** sets the book to **Reading**, removes its queue and backlog positions and updates `Current Page` and `Progress`. **Saving the last page finishes the read today**, including a reread. Use the finish form for a different date.

For example, if your book has `aliases`, a custom `Shelf` property and a `Status/Loaned` tag, updating the page keeps all three. Check [status values](../reference/properties.md#status-values) if an older note has two different status fields.

### Reading log

Each save adds a row to the book’s Markdown table, even with an empty note. Library skips an exact repeat of the last row. A lower page records another observation. To correct an earlier entry, edit that row in Markdown. The current page is a separate property.

```markdown
## Reading log

| Date | Page | Note |
| --- | --- | --- |
| 2026-05-04 | 75 | End of part one |
```

If Library reports that the log needs review, check for a second **Reading log** heading, changed column names, malformed rows or other writing inside the table section.

## Log finished, Edit finish and Read again

Run **Library: Log or edit finish…** on a **Reading** or **Queue** book with no previous finish, or on a finished book. On **Backlog**, **Wishlist** or **Index**, use **Set status…** → **Finished** for a first finish.

![Page actions on Before the Storm with Read again and Edit finish](../images/books-finish-menu.png)

| Action | Which read changes |
| --- | --- |
| **Log finished…** | Saves the first finish. |
| **Edit finish…** | Opens the latest finish with its recorded date. Correcting it leaves the read count unchanged. |
| **Read again…** | Logs another **completed** read. The date starts at today. To track pages during a new read, select **Reading** instead, then finish through the status menu or the last page. |

| Field | Behavior |
| --- | --- |
| **Finished** | Choose a day on or after the current start and no later than today. The first finish starts on today or an eligible publication day, according to **Default finish date**. |
| **Grade** | Choose A through D with plus or minus variants, or F. The first finish and edit forms show the current title grade if present. A reread starts at **Keep** followed by that grade, or **No grade**. Leaving it unchanged preserves the title grade. |
| **Favourite** | Starts at the current heart setting. Saves `Favorite` for the book. |
| **Review** | Starts blank. Text adds to **Review**. A reread adds a dated prefix. |

Use **Today**, **Yesterday** or **Last week** to fill the date. Single arrows move one day and double arrows move seven. For a first finish, **On release** appears when Library has an exact publication day through today, any recorded start is on or before it, and it differs from the other shortcuts. A finish opened from a specific month starts blank and must fall in that month.

**Save** sets `Date Completed`, `Status: Completed` and `Progress: 100`. With a known total it also sets `Current Page` to the last page. **Rereads** lists **Date**, **Grade** and **Notes** with the newest finish first. Library keeps the previous finish, records an earlier start in the row’s notes when needed and updates `Rereads` and `TimesCompleted`. A backdated read can appear below the latest finish.

**Library: Quick actions…** can show a **Finished** date. Changing it saves immediately for an unambiguous finish stored only in properties. With a **Rereads** table, the latest verified finish appears as read-only text. To correct it, choose **Page actions…** → **Edit finish…** when available. **Library: Grade…** changes `Rating` on a finished or already graded book. **Clear grade** removes the title grade.

### First review on a Markdown-only book

Run **Library: Edit review…** or choose **Library: Page actions…** → **Edit review…**. The editor opens blank for the first review. Enter your text and choose **Save**. Library adds `Review Added: true` to the note’s properties and writes your text under `## Review` as ordinary Markdown. It adds no Library code blocks or template markers. Your reading status and page stay the same.

Open **Edit review…** again to replace the saved text. Clearing the prose leaves the existing `Review Added` value in place. The **Review** field on a finish form appends text instead.

## Highlights

Run **Library: Add book highlight** from the open book. Check the title and path in **Add highlight**.

![Add highlight for Character Limit with a sample passage and an optional note](../images/books-add-highlight.png)

Enter the quotation in **Passage** and an optional single line of commentary in **Note**. **Save highlight** inserts a blockquote at the top of **Highlights**, creating the section if necessary. Use plain text for the passage. Duplicate passages, callouts, ambiguous headings and embedded comment markers can prevent saving. Library saves the passage and annotation in the book note. Open [Margins](../library/writing.md#margins) to find annotated passages across your books.

```markdown
## Highlights

> The ferry leaves at dawn.

**Note: Check the timetable.**
```

![Highlights with All selected, search, a margin note and Make a note](../images/books-margins.png)

| Control | Effect |
| --- | --- |
| **Notes** and **All** | In the grouped view, **Notes** shows annotations with their passages. **All** includes unannotated passages. The view starts on **Notes** when annotations exist. |
| **Search highlights and notes** | Matches every search word across the passage and its notes, ignoring case. **See all** expands more than six results. **Show less** returns to six. |
| **+ Note** or an editable margin note | Adds commentary to an unannotated passage or edits the existing annotation. Moving focus away saves. Escape cancels. If a save fails, **Copy** retains the draft on the clipboard and **Discard** dismisses it. |
| **Make a note** or **Open note** | Creates a separate note for the passage or opens the linked note already found in the selected folder. |

When shown, **Highlights** counts passages, **Notes** counts annotations and **Words kept** counts words in the passages. **Per 100 pages** uses the book’s page count. **Published to read** measures days from `Date Published` to `Date Last Read`. Highlight rank compares books with highlights.

### Make a note from a highlight

From **Page actions…**, choose **Make a note from a highlight…** and select a passage. In **Make a note**, edit the suggested **Title** and optionally enter **Your thought**. Choose an existing **Highlight notes folder** and press **Save choice** to remember the destination on this device. **No folder** clears the choice. Check the previewed path and press **Save** to create the Markdown note. Choosing the folder alone saves no passage. An existing match prevents another copy. Choose a title that is unique across the vault.

Use **Undo** on the save notice to reverse a supported edit. When leaving a changed review or logging form, **Keep editing** returns to the draft and **Discard changes** closes it without saving.

## Related controls

- [Title menus, quick notes and reviews](controls.md)
- [Update catalog information](../import/updates.md)
- [Title history and timeline](../library/history.md)
