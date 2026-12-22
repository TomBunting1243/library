# Reviews

Reviews collects the writing in your media notes. Run **Library: Open Library home** in Obsidian’s command palette and select **Reviews** in **Recently finished**. The **Reviews** link appears as soon as a collection has an indexed title or `Library/Reviews.md` exists. Select **Margins** at the top of Reviews to browse annotations on book highlights.

![Review previews grouped by year beneath the search and filter controls](../images/writing-reviews.png)

If the page is missing, open or create Library Home first. Select **Reviews** or **Margins**, check the proposed path (`Library/Reviews.md` or `Library/Margins.md`) and choose **Create page**. **Undo** can remove a newly created page while it remains unchanged. The writing stays in the source notes. If **Another note already uses this path** appears, check the named file. Library leaves it in place.

To embed either view elsewhere, use one of these `library` blocks. If the code appears in Reading view, check **Settings → Library → Media pages → Interactive Library blocks**.

```library
view library-reviews {}
```

```library
view library-margins {}
```

## Review filters

Reviews follows your [selected collection folders](../setup/folders.md). Movies and Games use notes directly in their folders. Books and TV include subfolders. Reviews includes TV seasons and episodes and skips the `Playlists` branch directly under the selected TV folder. Changing a folder updates the open archive. Unassigned collections contribute no entries. A review needs readable prose in a distinct review section. A rating alone or a section containing only images gives no preview. For example, Library can show this section in Reviews.

```markdown
## Review

The final scene returns to the empty station from the opening shot.
```

| Control | What it matches |
| --- | --- |
| **Search your reviews** | Every word you enter must occur in the review text, in any order and without regard to case. Title and grade are separate from the text. |
| **Media** | **Movies**, **TV**, **Books** or **Games**, where available. |
| **Grade** | An available `Rating` from A+ through D− or F. |
| **Year** | The first usable date from `Date Completed`, `Date Watched`, `Date Finished` or a review line such as `finishedDate:: 2026-03-10`. |
| **Quick notes and episodes** | Off by default. Adds Quick note callouts and TV episode reviews. A title can contribute separate entries for its review and quick note. |
| **Margins** | Opens book annotations. |

Filters combine. Return a menu to its heading to remove that restriction. **Nothing matches** offers **Clear** to remove the search text and menu filters while keeping the toggle setting. If only quick notes or episode reviews match, turn on **Quick notes and episodes**. **No reviews yet** means the selected collections have no readable entries. Counts update as notes load and include a warning if files could not be read.

The unfiltered **From your archive** card picks a review of at least 30 words at random when one is available. Year groups run newest first, with **No date** last. Select the cover or title to open the source. Right-click or long-press either for the file menu. **Read all** expands a clipped preview to rendered Markdown, including images. **Show less** restores the preview. To change the text, open the source and use **Library: Edit review…** where available.

## Margins

Margins reads notes marked `Type: book` in the selected Books folder. With no confirmed Books folder, the view is empty. An annotation belongs under a level-two Highlights heading. Keep the note in one paragraph.

```markdown
## Highlights

> The map shows the old shoreline.

**Note: When did the shoreline change?**
```

This creates one margin entry. Searching for `change` finds it. Searching for `map` misses it because that word appears only in the quotation.

![Margins with Questions enabled, showing an annotation, its quoted passage and the source book](../images/writing-margins.png)

| Control | Effect |
| --- | --- |
| **Search your margins** | Matches all typed words in the annotation, ignoring case. |
| **Year** | Uses the book’s first available date from `Date Last Read`, `Date Completed` and `Date Published`. |
| **Outlet** | **Books** selects book entries. The standalone view reads books only. |
| **Topic** | Filters by the source’s `Topic`. Menu choices come from the books in the list. |
| **Questions** | Off by default. Keeps notes ending in a question mark, allowing closing quotation marks and spaces. |
| **Reviews** | Returns to the review archive. |

**From your margins** highlights a note of at least five words when no filter is active. Each year initially shows up to 20 notes. Filtered results form one list with up to 100 visible. **See all 𝑛** expands the group and **Show less** collapses it. If there are no matches, **Clear** resets the search, menus and **Questions**. Right-click or long-press the annotation for the file menu. Select the annotation or its source line to open the book at that line. Cmd-click or Ctrl-click opens it in another tab.

## Make a note

For an annotation attached to an identifiable highlight, select the file-plus icon **Make a note**. A previously linked highlight offers **Open note** instead.

![Make a note with a suggested title, a comment and the Reading notes folder selected](../images/writing-highlight-note.png)

1. Check the quotation and edit the suggested **Title**. Enter an optional comment in **Your thought**.
2. Choose an existing **Highlight notes folder** and select **Save choice** if the choice changed. The destination applies on this device. Choose **No folder** and then **Save choice** to clear the destination. If no folder is available, create one in Obsidian and reopen the sheet.
3. Check the destination and select **Save** to create a separate Markdown note. A pending folder choice, an invalid title or an already saved highlight prevents saving. Choose another title if a note with that name exists. **Undo** removes the new note if it still matches the saved version.

[Book highlights and reading notes](../notes/books.md) · [Undo a change](../help/undo.md)
