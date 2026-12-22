# Library home and Now

Run **Library: Open Library home** in Obsidian’s command palette to see current activity and finish history for titles in your selected Movies, TV, Books and Games folders. Home opens `Library/Library.md`. If the note is missing, **Create note** adds it. To create Home and several collection pages together, use [Home and collection pages](../setup/folders.md#home-and-collection-pages). For the first five titles in your queue, use **Library: Open Now** or the Library ribbon icon to reveal the Now pane in the right sidebar.

![Library totals, four collection tiles, Search Library, Saved items and Continue](../images/home-overview.png)

## Library

| Control | What it shows or opens |
| --- | --- |
| **All** | The default total and title count for each collection. **Loading titles…**, **Loading counts…** or a count marked **so far** means indexing is incomplete. |
| **Not started** | Counts Queue, Backlog and Index, plus books and games already on [Wishlist](collections.md#jump-to-a-section) even when the setting is off. Active titles and previously watched movies stay out of the count. The switch changes only the totals. |
| **Movies**, **TV**, **Books**, **Games** | Opens the collection. The smaller number shows movies in Queue, shows you’re watching, books you’re reading or games you’re playing. Waiting shows and games drop out of the active counts. |
| **Timeline** | Opens dated activity across the collections. |
| **Log…** | Opens the picker for recording activity on an existing title. |
| **Add** | Choose **Movie…**, **Show…**, **Book…** or **Game…** to open its catalog and add sheet. |
| **Search Library** | Opens search across collections. |
| **Saved items** | Opens saved searches and playlists. |

Obsidian remembers **All** or **Not started** on this device. The **Libraries** chevron by the title opens the page menu, with a check beside the current page and counts for indexed collections. With the count switch focused, use the arrow keys to cycle, Home for **All** or End for **Not started**.

![Not started counts for each collection with the Continue shelf still visible](../images/home-not-started.png)

### Title menus

Select a title to open its note. On Home, hold Command or Ctrl while opening a title or collection to use a new tab. Right-click or long-press a title on Home or in Now for Obsidian’s file menu. Available Library actions depend on the note type, status and folder.

| Menu action | Result |
| --- | --- |
| Log or finish action | Opens the relevant sheet for the title, such as **Log next episode…** for a show. |
| **Set status** | Shows the current choice with a checkmark. Choosing another status moves the title and can open a start or finish sheet. |
| **Grade** | Select a letter grade or use **Clear grade** when a grade exists. |
| **Favourite** | Toggles the note’s `Favorite` property. |
| **Quick note…** | Opens the title’s short note editor. |
| **Add to playlist…** | Opens the title in a new tab if needed, then opens the playlist picker. |

## Continue and recent activity

![Continue with playlist progress, New episodes and Highlighted lately](../images/home-activity.png)

**Continue** shows up to 16 entries. The count includes entries beyond the visible strip. Scroll sideways for more covers. Active shows, books and games appear in order of last activity, followed by unfinished playlists you follow and then movies in queue position order. A playlist uses its next title’s artwork, shows the number finished and opens the playlist. Progress bars appear where progress is available.

**Waiting on you** opens the [catch-up choices](catch-up.md) for shows and games without recent activity. It can appear even if Continue has no covers.

| Card | Contents and controls |
| --- | --- |
| **New episodes** | Up to five shows at first, newest air date first. **Latest aired** gives the air date. A count tells you how many episodes are ahead in the same season. **Season … is out** appears when the next season has begun. Library needs viewing progress and a latest regular episode within the past 90 days. |
| **Highlighted lately** | Up to five books with a `Date Last Read` in the last 30 days that aren’t Reading or Completed. **Start reading** changes the book to Reading and moves it into Continue. **Undo** reverses the change. |
| **Recently added** | The newest 16 titles by `Date Added`, using the file’s creation day when the property is missing or invalid. |
| **Coming up** | Up to eight entries at first, earliest date first. Includes releases, series debuts and upcoming episodes from today through 30 days ahead. A season premiere can appear up to 180 days ahead. Set `Suppress From Upcoming` to `true` on the title to hide it. |

**See all …** expands New episodes or Coming up. **Show less** restores the shorter list. Empty cards disappear. Coming up skips ordinary release dates for completed or abandoned titles. A returning show can still have an upcoming episode.

Ordinary release dates come from your notes. To get episode schedule updates, connect [TMDB](../setup/services.md) and turn on **Settings → Library → Metadata services → Check for new TV episodes**. This is off by default. Library sends eligible show IDs from the selected TV folder to TMDB daily, including queued and completed shows. Failed checks retry hourly. The schedule is stored on this device. **Checked … days ago** appears from three days onward.

## This year and the last twelve months

![Year totals and a selected month with its finishes and Show recent](../images/home-month.png)

The **… so far** section counts finishes from January 1 through today. **Movies watched**, **Shows finished**, **Books finished** and **Games finished** compare with the same point last year. **Hours of film** adds available runtimes for this year’s watches, rounds to whole hours and gives a weekly average. It appears when the result is positive.

Library uses `Date Completed`, plus movie `Rewatches` and book `Rereads`. A month such as `2025-04` counts in April and sorts after that month’s dated entries. An undated finish contributes no month.

- Hover over or focus a bar to preview the month’s breakdown by collection. On a touch screen, drag across the bars and release on a month.
- Select a bar to replace **Recently finished** with all finishes in that month. Select it again or choose **Show recent** for the latest eight finishes, with dates, grades and repeat labels where available.
- **… in past years** shows the same calendar month in earlier years. Each title appears once at its most recent matching finish, highest grades first.
- **Reviews** opens [your reviews](writing.md) at `Library/Reviews.md`. The button appears when a collection has titles or the Reviews note already exists.
- **Your 2026** appears under **2026 so far** after the first dated finish of the year. The year changes with the calendar.

If a page is missing, check the destination beside Library home and choose **Create page**. **Cancel** leaves the vault unchanged. **Undo** on the creation notice removes an unchanged new page. If another note already uses the path, Library leaves it alone. Check the existing note in Obsidian before deciding whether to move it.

## Your year

![Annual recap with year selector, collection counts, Your number ones and busiest month](../images/home-recap.png)

For example, **Your 2026** opens `Library/Your 2026.md`. The year switch offers the nearest earlier and later years with finishes through the current year. Choosing a year opens its own note. Hold Command or Ctrl to open it beside the current recap.

| Section | How to read it |
| --- | --- |
| **Finished** | The year’s finish count. Select a collection count to open its [annual page](#annual-collection-pages-manual-setup). The count stays plain if there’s no unique match. |
| **Your number ones** | One graded finish per collection. `Year Rank` takes priority only for titles released in the recap year. Higher grades win ties, then the latest finish. Select the title to open it. |
| **… was your busiest month** | The month with the most finishes. The earlier month wins a tie. The chart separates collections by color. |
| **First and latest** or **First and last** | The earliest and latest entries when there are at least two finishes. |
| **Your line** | **Pick a line…** reads the year’s reviews. **Find a line** matches all entered words across a sentence and its title. Eligible sentences have 6–40 words. Selecting one saves `Favourite Line` and a `Favourite Line From` link on the recap. **Change…** replaces the choice. If no lines qualify, the empty card can disappear when the picker closes. |

![Pick a line with two excerpts and the title of each review](../images/recap-line.png)

If the recap or the source review changes while you’re choosing a line, Library can refuse to save it. Reopen **Pick a line…** to load the current text. **Undo** in [Recent changes](../help/undo.md) restores the previous recap.

## Annual collection pages (manual setup)

**Your 2026** counts what you finished in 2026. **2026 in movies** counts films by release year. If you watch a 2024 film in 2026, it counts in the 2026 recap and on the 2024 movies page.

Annual pages are optional. In your selected Movies folder, create a note called `2026 in movies.md`. For example, if you chose `Cinema`, use `Cinema/2026 in movies.md`. In Source mode, paste the following at the very start of the empty note, including the lines of three dashes.

````markdown
---
Type: playlist
Playlist Kind: Annual
Media Type: movie
Year: 2026
---

```library
view library-year {"medium":"movie"}
```
````

Turn on **Settings → Library → Media pages → Interactive Library blocks** and open the note in Reading view. The header counts completed movies from that release year. **Upcoming** counts releases dated today or later. **Add movie** opens the catalog. **Your 2026** opens the recap. To list or rank individual films, embed a Base filtered to the release year below the block.

- To add a TV, Books or Games page, create the note in that collection’s selected folder. Use `tv`, `book` or `game` in both `Media Type` and the block’s `medium`.
- The collection buttons open other pages for the same year. The arrows open the previous or next calendar year when that page exists.
- Keep one unfiltered annual note per collection and year. If you set `Playlist Source Folder`, it must match the selected folder exactly. A duplicate, a different source or an unsupported type can prevent navigation.
- For a separate genre page, add a property such as `Require Genre: Drama`. The counts use matching titles, and the arrows follow that genre. The recap links only to the unfiltered page.

## Now

![Now sidebar with Up next and Recent changes including Undo](../images/home-now.png)

**Up next** combines the four queues. The first five titles appear by numeric `Queue Position`, with unnumbered titles after numbered ones and ties in title order. A row shows the medium and the first available detail from `Next Step`, page progress, episode progress or creator, network or platform information. Choose the row to open the note. **Nothing queued yet** offers **Set up Library**. Add a title to Queue from a collection or title note to populate this list.

**Recent changes** shows up to three changes from the current session. Use the action beside an entry, such as **Undo**, while available. **See all …** opens the longer list when there are more than three.

[Browse collections](collections.md) · [Add a title](../import/add.md) · [View history](history.md)
