# Timeline

Timeline shows dated activity from titles in your selected Movies, TV, Books and Games folders. Run **Library: View timeline** from Obsidian’s command palette or select **Timeline** on Library home. To look up a single title, use **Library: View title history**. To record activity, use **Library: Log…**.

![Timeline with year and media filters and dated activity in newest-first order](../images/history-timeline.png)

## Timeline controls

Entries appear newest first. Each row identifies the note by title and vault path. The summary counts entries and distinct titles separately. Two watches of one movie count as two entries and one title.

| Control | Effect |
| --- | --- |
| **Year** | Starts at **All years**. Select a year represented in the loaded dates. |
| **Medium** | Starts at **All media**. Choose **Movie**, **TV**, **Book** or **Game**. Both filters apply together. |
| **Show more entries** | Reveals up to 40 more matches from the dates already loaded. Changing a filter returns to the first 40. |
| **Read details from 12 more notes** | Reads another group of activity notes. The number drops for the last group. Additional dates and details can change the results. |
| Entry | Opens the history for that title. |
| **Find a title** | Leaves Timeline and opens the title picker, including titles without dated activity. |
| **Done** | Closes Timeline. Reopening starts with both filters cleared. |

Timeline can display dates from properties while it reads details from note bodies. Check the count of notes read before treating a year as complete. For dates recorded only in TV episode reviews, use **Find a title**.

## View title history

**Find a title to see its history** lists up to 20 eligible titles, with the active title first and recently edited notes next. Type to search the selected collections. Check the path to distinguish editions or titles with the same name. Use **Show all 𝑛 results** for more than 20 matches. During indexing the row can read **Show 𝑛 results so far**. At the search limit it reads **Show the first 500 results**. Refine the query to narrow the list. Use ↑ and ↓ to move, Enter to select and Esc to close.

![Title history for 10 Things I Hate About You with a dated watch and rewatch](../images/history-detail.png)

| Medium | Entries and details |
| --- | --- |
| Movie | **Watched** and **Rewatched**. Each dated viewing can show a grade, source and viewing note. A typed format appears as text, for example `A · Blu-ray`. A linked theater appears by name, for example `A · Vista Cinema`. Open the movie note to follow the venue link. If viewing dates and the history table disagree, check the source note. Timeline can show a date without its grade, source or note. |
| TV | **Watched** with the episode code and title when available. |
| Book | **Read** with a page number and any session note, **Finished reading** and **Reread**. |
| Game | **Started playing**, **Played** and **Finished playing**. Sessions show the playthrough number, hours and any session note. |

**Open note** opens the source. **Back to titles** returns to the search with its query. If you selected a Timeline row, **Back to timeline** restores the filters and tries to return to that entry. **Done** closes the sheet. If the note or collection changed while the sheet was open, choose the title again for a fresh reading.

## Log…

Select **Log…** on Library home or run **Library: Log…**. With **Find a title to log** empty, the picker starts with **This note** when eligible, then active shows, books and games, followed by the movie queue and queued shows, books and games. Each title path appears once.

![Log a title picker with This note and suggestions from multiple collections](../images/history-log.png)

Type to search beyond the suggestions. The first 20 matches appear with **Show all 𝑛 results** when more are available. Press Enter or select a row to continue.

| Selection | What opens |
| --- | --- |
| Movie | A watch or rewatch with an optional [service, format or theater](../notes/movies.md#watched-on). |
| TV | The next eligible episode. Shows without an available next episode may be absent. |
| Book | Reading progress, or a reread for a completed book. |
| Game | Log a session for **In Progress** or start a game. In a custom Games folder, you can start from **Queue**, **Backlog**, **Wishlist** or **Index**. Other statuses open the note. A game already on Wishlist can start even when new Wishlist choices are off. |

Select a suggestion to review the details. Save in the title’s own sheet to record the activity. An undated movie watch has no day to display in Timeline. Timeline reads those notes and keeps no separate log. A picker opened from a month in a collection is limited to that medium and month. For movies, choose a day in the selected month through today. For a custom Movies folder, open the movie and enter the full date in the [compact log](../notes/movies.md#log-watch-and-log-rewatch).

[Movie watch history](../notes/movies.md) · [Book progress](../notes/books.md) · [Game sessions](../notes/games.md)
