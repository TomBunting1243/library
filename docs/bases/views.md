# Library views in Bases

Open the view menu in a Base to choose how Library displays the matching files. Set options on each view separately. In a [Markdown Base](bases.md), put each option alongside `name` in that view’s YAML. Use `note.` for a note property, including names with spaces, as in `date-movie: note.Date Completed`.

![Base view menu with named Library layouts](../images/bases-layout-picker.png)

| Layout | YAML `type` | Results |
| --- | --- | --- |
| **Library posters** | `library-posters` | Cover grid in Base order, with optional priority for downloaded games |
| **Library up next** | `library-up-next` | Queue positions or playlist order |
| **Library watch timeline** | `library-timeline` | Events grouped by month |
| **Library chart** | `library-chart` | Counts, sums or averages |
| **Library best of the year** | `library-year-ranking` | Ranked and unranked titles |
| **Library upcoming releases** | `library-year-calendar` | Release calendar and agenda |

## Library posters

Library looks for `display_cover`, then `Cover`. Use a local image link or a supported catalog image. If the cover is unavailable, the poster shows the title. The caption takes `Title` or the filename, then the year and one detail. The standard detail is the director, network, author or game platform. A backlog game can show estimated hours from `HLTB Main`. A playlist shows its kind and item count.

| Option | Key and default | Effect |
| --- | --- | --- |
| **Badge property** | `badge-property: note.Status` | Shows the status with grade and completion indicators where available. A repeated status word disappears if every card in a multi-card view shares it. Choose `note.Rating` for the grade alone or another field for a text badge. |
| **Detail property** | `meta-fact-property`, unset | Replaces the standard detail. Try `note.Studio` on films that have it. A Quick note takes precedence. |
| **Show progress** | `show-progress: true` | Shows a bar when a progress value exists and status is `Watching`, `Reading`, `Playing`, `In Progress` or `Rewatch`. |
| **Show favourite** | `show-favorite: true` | Shows the heart for `Favorite: true`. Turning it off leaves the note unchanged. |
| **Downloaded games first** | `downloaded-first: true` | Moves downloaded games ahead of other results within each group. Use `false` to keep Base order. |

For books, page 60 of 240 fills a quarter of the bar. Without a positive page total, Library reads `Progress` as a percentage. Shows can use watched episodes divided by total episodes. For non-book titles using `Progress`, `0.5` and `50` both mean half.

To set a custom order for existing poster groups in YAML, use `group-order: [Queue, Backlog, Index]`. Unlisted groups follow. This option does not create the groups.

## Library up next

Filter to `note.Status == "Queue"` for a queue. Each group sorts by ascending `Queue Position`, then lists titles without a position under **Not ranked** in ascending `Date Added` order. Ties follow Base order. Rows show the next step, page progress or a title detail. Mixed lists include the medium. To [move a title](actions.md#move-a-queue-row), use the complete queue for a selected collection. The result can include titles in a custom folder.

**Playlist order (read-only)** uses `playlist-order: false` by default. Set it to `true` to keep the incoming Base order, hide move controls and show **Order is set in the playlist**. Library also detects a `Priority` formula based on `Playlist Items`. The option alone does not select playlist members. [Change their order in the playlist](../library/playlists.md).

## Library watch timeline

Remove any positive result limit to display the timeline. The timeline sorts events newest first within each Base group. Ties keep the Base order. A date such as `2026-06-02` shows its day and weekday. `2026-06` files an event in June without assigning a day. Expand **Undated** for missing or invalid dates.

![Three movie watches grouped by month with the latest month first and a grade on each row](../images/bases-timeline.png)

| Option | YAML key | Default |
| --- | --- | --- |
| **Date property · Movies** | `date-movie` | `note.Date Completed` |
| **Date property · TV** | `date-tv` | `note.Date Completed` |
| **Date property · Books** | `date-book` | `note.Date Completed` |
| **Date property · Games** | `date-game` | `note.Date Completed` |
| **Date property · Other** | `date-other` | `note.Date Completed` |
| **Date property · Episodes** | `date-episode` | `note.Date Watched` |

The episode field takes precedence for `Type: tv-episode` or an episode code such as `S01E02`. To show when games entered the library, set `date-game: note.Date Added`. Choose a property for every kind present. Clearing a required field can produce **Choose a date property in view options**.

Library includes dates from `Rewatches` and `Rereads`. A film with two recorded watches can produce two rows. A grade disappears when Library cannot assign it to a particular watch or read.

In an ungrouped timeline with at least two months, click a month heading to open **Jump to month**. Search by month name or `2026-06` and choose the destination. If your Movies index includes the **By date watched** view described below, it can also group watches by year.

### Log a completion from a month

Choose **Add…** beside a current or past month, select a title and enter a day in that month no later than today. The sheet starts with a blank date. Review the entry and save it to the selected title.

This shortcut requires a **Library watch timeline** on the matching collection page. Use the exact view name below, set its date property to `Date Completed` and put the listed conditions together under `filters` → `and` on the Base. Keep the timeline ungrouped, with no result limit or extra view filters.

| Collection page | View | Required conditions |
| --- | --- | --- |
| `Library/Movies/Movies.md` | **By date watched** | `file.folder == "Library/Movies"` and `Status == "Completed"` |
| `Library/Books/Books.md` | **By date finished** | `file.inFolder("Library/Books")`, `note.Type == "book"` and `Status == "Completed"` |

If you use a custom Books folder, the page’s `file.inFolder(...)` filter must name that folder. Moving the collection page or copying its timeline into another note leaves the timeline available for browsing without **Add…**. For a custom Movies folder, log the watch from the title.

## Library chart

Choose **Group by** to set the categories and **Measure** to choose what to calculate. With the default settings, each row counts notes with the same `Status`. The built-in table draws a bar for each positive value. When there are more than 100 group and split combinations, Library adds **Previous** and **Next** above the table. Each page holds up to 100 rows.

If the optional Charts plugin (`obsidian-charts`) provides a graph, hover over or select a bar or point for its value. The **Chart** setting changes the graph shape. The table uses the same calculations.

![Movies by status with three completed, three queued, one index and three upcoming titles](../images/bases-chart.png)

| Option | Key and default | Effect |
| --- | --- | --- |
| **Chart** | `chart-type: bars` | **Bars** (`bars`), **Horizontal bars** (`horizontal-bars`) or **Line** (`line`) for the graph. Bars turn horizontal below 480 pixels with more than five groups. |
| **Group by** | `group-by: note.Status` | Required category for the chart. Obsidian’s separate **Group** control produces a chart per Base group. |
| **Measure** | `measure: count` | **Count** (`count`) counts notes. **Sum of** (`sum`) and **Average of** (`average`) use the number field. |
| **Number property** | `number-property`, unset | Required for sums and averages. Blank and nonnumeric values drop out. |
| **Split by** | `split-by`, unset | Adds a series per distinct value. Use `note.Type` to separate media in each category. |
| **Group dates by** | `date-bucket: none` | **None** (`none`) keeps individual labels. **Month** (`month`) or **Year** (`year`) groups dates chronologically. |

For average book length by completion month, filter the Base to finished books and use this view.

```yaml
views:
  - type: library-chart
    name: Average pages per book
    group-by: note.Date Completed
    date-bucket: month
    measure: average
    number-property: note.Pages
```

Missing categories and unrecognized bucket dates appear as **Unspecified**. A note with two genres contributes once to each distinct genre when grouped by genre. The overall graph metric counts that note once. Empty combinations show zero for counts and sums or a dash for averages.

## Library best of the year

Filter to one year and the finished titles you want to compare. For example, add `note.Year == 2026` and `note.Status == "Completed"` to a movie Base. Use `note.Year` for the release year. To rank movies by the year you watched them, filter on `Date Completed` instead. The view uses every matching file and has no Library options. It does not infer a year from the view name.

`Year Rank` sorts from lowest to highest. Ties use the higher letter grade, then the earlier finish, then the file path. Unranked titles appear under **Rank your year** or **Not ranked yet**, highest grade first and most recent finish first within a grade. [Rank and move titles](actions.md) to save the order.

## Library upcoming releases

**Release date property** (`date-property`) is unset by default. Library uses `First Aired` for TV and `Release Date` otherwise. Set `date-property: note.Release Date` to use that field for every result. Filter by status separately if you only want `Upcoming` notes.

![Upcoming releases calendar with the selected date and its matching agenda row highlighted](../images/bases-calendar.png)

The calendar shows valid days from today onward, earliest first. **Out today** or **Next up** opens the first title on the nearest date. The countdown uses days. Choose a marked day to highlight its agenda rows and choose it again to clear the highlight. Open an agenda row for the title or right-click for the file menu. Expand **No date yet** for entries without a complete valid `YYYY-MM-DD` date.

[Create or embed a Base](bases.md) · [Select, edit and reorder titles](actions.md) · [Note properties](../reference/properties.md)
