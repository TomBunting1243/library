# Properties and Markdown blocks

Open a title in Obsidian and switch to **Source mode** to see the properties between the first two `---` lines and the Markdown below. Library uses the properties to identify the title, include it in searches and collections, and display its status and history.

![Existing movie note with properties, an older Quick Note field and the Quick note and Summary callouts](../images/properties-source.png)

For a short note you can write yourself, use one of the [movie](#movies), [TV](#tv), [book](#books) or [game](#games) examples below. Save it in the corresponding folder selected in Library. You can leave out catalog IDs, tags and generated blocks. Adding a title from a catalog supplies more details when available.

## Reading the properties

Use one key per line, with the spelling and capitalization shown here. A list can use brackets or one indented `- ` line per item. Quote wikilinks, identifiers with leading zeroes and text containing a colon followed by a space. Use unquoted numbers and `true` or `false` for checkboxes.

| Property | Value | Use |
| --- | --- | --- |
| `Type` | Text, `movie`, `tv`, `book` or `game` | Identifies a title in its configured folder. A TV series also uses `Series: true`. |
| `Title` | Text | Display name. The filename identifies the file and can include a year or author to distinguish editions. |
| `Status` | Text from the table below | Collection and available actions. |
| `Queue Position` | Positive number | Order in Queue, starting at 1. Use the queue controls to reorder titles together. |
| `Rating` | Text or empty | Personal grade. Allowed values are `A+`, `A`, `A-`, `B+`, `B`, `B-`, `C+`, `C`, `C-`, `D+`, `D`, `D-`, `F`. Blank means ungraded. |
| `Favorite` | Checkbox | `true` displays the favourite heart. |
| `Quick Note` | Text | Older short note used by cards and lists. **Library: Quick note…** opens the populated copy, including when the body is empty. If the property and the body contain different text, resolve the two drafts in Markdown. A successful edit saves to the body and removes the property. |
| `Date Added`, `Date Modified` | Dates | When the title was added or updated. |
| `Date Started`, `Date Completed` | Dates | Start or finish recorded by the relevant action. A repeat viewing or reading can also have its own history row. |
| `Progress` | Number from 0 to 100 | Percentage read or watched when tracked. |
| `Playlists` | List of links | Playlists this title belongs to, including TV playlists. |
| `Collections` | List of links | Related collections recorded on the title. Library checks `Playlists` for playlist membership. |
| `Genres` | List of names | Search and grouping. |
| `display_cover`, `display_banner` | Image path, link or URL | Main artwork and wide image. Existing notes can also use `Cover` and `Banner`. `poster_url` and `banner_url` can retain source URLs. |
| `aliases`, `tags`, `cssclasses` | Lists of text | Obsidian names, tags and display classes. |
| `library_connections_pinned`, `library_connections_hidden` | Lists | Choices made in Connections for this title. |

Dates for activity use `YYYY-MM-DD`, for example `2025-04-18`. Catalog dates can be less precise. A blank field means no recorded value. Avoid keeping two copies of a property under different spellings. For example, Library reads older `rating` and `poster` fields, but `Rating` and `Cover` take precedence even when empty.

### Status values

Use **Library: Set status…** to change a title’s status within its collection. For a start, session, watch or finish, use **Library: Log…** so dates, progress and history agree. Typing a status alone does not create an activity record.

| Stored `Status` | Applies to | Meaning |
| --- | --- | --- |
| `Queue` | All titles | Up next |
| `Backlog` | All titles | Already available to you for later |
| `Wishlist` | Books and games | A title you want to get |
| `Index` | All titles | Cataloged without deciding when to start |
| `Watching` | TV series | Started watching |
| `Reading` | Books | Reading in progress |
| `In Progress` | Games | Active playthrough, listed under Playing |
| `Completed` | All titles | Watched for movies, Finished for series, books and games |

**Wishlist for books and games** is off by default. Turn it on in **Settings → Library → Collections** to choose **Wishlist** when adding a book or game or changing its status. Turning it off leaves existing `Status: Wishlist` values intact. You can still search for `kind:book status:Wishlist` or `kind:game status:Wishlist` and move those titles to another status. A title has one status at a time.

New titles do not need a status tag. On older notes, Library can update an existing tag that exactly matches the previous status. For example, finishing a book with `Status: Reading` changes `Status/Reading` to `Status/Completed`. Other tags such as `Status/Loaned`, Obsidian `aliases` and unrelated properties stay in place. If both `Status` and `status` exist and disagree, check the note in Source mode and keep the intended value before trying again.

For a [game](../notes/games.md) in progress, **End and move** sets `Status` to the selected destination and records `Abandoned` in playthrough history. Upcoming depends on release information and can overlap a title’s own status.

### Release and catalog information

| Property | Value and meaning |
| --- | --- |
| `Release Date` | A catalog date, sometimes only `YYYY` or `YYYY-MM`. A series uses `First Aired`. |
| `Release Phase` | `Released` or `Dated` where supplied. Dated indicates a scheduled release. |
| `release_date_precision` | `year`, `month` or `day` for a known date. |
| `release_date_type`, `release_date_region`, `release_date_source` | Text identifying which release the date describes, the market and the source. |
| `Metadata Sources`, `Metadata Review Status`, `Metadata Checked At` | Sources, review state and last check where recorded. |
| `Movie Schema Version`, `TV Schema Version`, `Book Schema Version`, `Game Schema Version` | Whole numbers describing the file format. Leave the generated version in place. |

Catalog identifiers connect a note to an external record for matching and updates. Leave unknown identifiers out. A matching title or filename alone can refer to another edition, remake or series.

## Letter grades in Markdown

When you add a graded title in Markdown-only mode, Library saves your letter grade in the `Rating` property and under **Grade** in the note body. For example, a movie with `Rating: A-` shows **A-** in Reading view. In Source mode, the section looks like this:

```markdown
## Grade

**A-** <!-- library-grade:v1 -->
```

The comment identifies the grade Library can update when you change or clear it. A heading you wrote yourself is not a Library grade. Catalog scores and individual grades in your watch, reading or play history stay separate.

For property-only grades, turn off **Write letter grade in Markdown** under [Settings → Library → Notes and logging](settings.md#notes-and-logging). Changing the switch does not rewrite existing notes. If you later save a grade with it off, Library updates the property and removes its own body grade. Turn it back on and save a grade to write the body text again. If you added your own writing under **Grade**, clearing the grade preserves the heading and your writing. Library will not take ownership of that heading again.

## Movies

| Property | Format and meaning |
| --- | --- |
| `tmdb_id`, `imdb_id` | Positive TMDB movie number and IMDb text ID such as `tt0133093`. |
| `Year`, `Runtime` | Release year and running time in minutes. A year can be known even when the exact release date is missing. |
| `Director`, `Writer`, `Starring`, `Production Companies`, `Distributor` | Names or links for the credits and distribution. Lists can contain more than one entry. |
| `tmdb_rating`, `Rotten Tomatoes` | Catalog scores, separate from the personal grade. |
| `Theater` | The first viewing’s source. [Watched on](../notes/movies.md#watched-on) saves a service or format as plain text, for example `Theater: ["Blu-ray"]`. A venue uses a wikilink. |
| `Viewing-Notes` | Details about the screening. Older files can use `Viewing Notes`. |
| `Rewatches`, `TimesCompleted` | Viewing dates and count where recorded. A rewatch keeps its own source in the history table without replacing the first source. Keep dates and counts consistent with the table. |
| `production_budget_usd`, `domestic_gross_usd`, `international_gross_usd`, `worldwide_gross_usd` | Monetary amounts in US dollars when known. `box_office_source` and `box_office_data_as_of` identify the source and date. |

For example, with Movies set to `Cinema`, a first watch at a saved venue can record `Theater: ["[[Cinema/Theaters/Vista Cinema|Vista Cinema]]"]`. Choosing a source adds no service account, playback tracking or download properties. Recent name suggestions stay on the device, outside the movie note.

```markdown
---
Type: movie
Title: The Matrix
Status: Index
Year: 1999
---

> [!quick-note] Quick note
> Compare the opening and closing shots.

## Notes
```

## TV

Series, seasons and episodes have distinct identities. Add the series through Library to create linked season and episode records from the catalog. This short example identifies a series only.

```markdown
---
Type: tv
Series: true
Title: "Planet Earth"
Status: Backlog
First Aired: 2006-03-05
---
```

| Note | Properties and meaning |
| --- | --- |
| Series | `tmdb_id` is the series number. `First Aired` and `Last Aired` are dates. `Network` and `Created By` name the network and creators. `Airing Status` describes the production. `Status` records personal viewing. |
| Series totals | `Total Seasons`, `Total Episodes`, `Current Season` and `Current Episode` are counts or positions where available. |
| Season | `Type: tv-season` identifies the season. `Show` links to the series. `Season` can be a number or text such as `2/5` or `2/?`. `Episodes` counts episodes. `Date Aired` records the season premiere. Imported season statuses include `Planning`, `Watching`, `Finished` and `Dropped`. |
| Episode | `Type: tv-episode` identifies the episode. `Series` is a quoted series wikilink here. `Season` and `Episode Number` are whole numbers. `Code` combines them, for example `S02E03`. |
| Episode activity | `Date Aired` and `Date Watched` are dates. `Completed` is a checkbox. `Rating` and `Favorite` apply to this episode. `Summary` contains the synopsis. |

A season can list an episode under **Episodes** before it has a separate file. Use the episode controls to keep the listing and any episode note in agreement.

## Books

```markdown
---
Type: book
Title: Dune
Author: ["Frank Herbert"]
Status: Backlog
Publish Year: 1965
---
```

| Property | Format and meaning |
| --- | --- |
| `Author`, `Publisher`, `Subtitle`, `Series` | Author names or links, publisher, subtitle and book series when supplied. |
| `Publish Year`, `Release Date` | Year and available date. `release_date_type` distinguishes `First published` from `Publication date (edition)`. `release_date_precision` records `year`, `month` or `day`. `release_date_source` can link to the source record. |
| `ISBN 10`, `ISBN 13` | Quote the values to preserve leading zeros. `"0441172717"` and `"9780441172719"` identify the same edition. |
| `Open Library Key` | Work path such as `/works/OL20893680W` or edition path such as `/books/OL28439584M`. [Find edition by ISBN…](../import/updates.md#find-an-edition-by-isbn) keeps the work key and adds the matching ISBN to the note. |
| `Open Library URL`, `URL` | [Update info](../import/updates.md#book-editions) can also identify the work or edition from an Open Library link here or in `release_date_source`. |
| `Google Books ID`, `Google Books URL` | Older notes can retain a volume ID and link for local matching. Library leaves them in place when updating from Open Library. |
| `Pages`, `Current Page` | Total pages and current page as whole numbers. A new book can start at page 0. |
| `Rereads`, `TimesCompleted` | Date list and total readings. When a Rereads table exists, the date list can include the original finish. `Date Completed` records the latest finish. |
| `Readwise Book ID`, `Readwise Document ID` | Optional identifiers on imported notes. You can save highlights and annotations without these fields. |

## Games

This example shows a game on [Wishlist](#status-values). You can still open it and change its status with Wishlist turned off.

```markdown
---
Type: game
Title: Portal
Status: Wishlist
Platforms: ["PC"]
---
```

| Property | Format and meaning |
| --- | --- |
| `IGDB ID`, `IGDB URL`, `Steam App IDs`, `Steam Store URL` | Positive IGDB number, catalog URL, list of Steam app numbers and store URL. |
| `Release Year`, `Release Date` | Original release year and date. |
| `Developer`, `Publisher`, `Franchise`, `Game Modes`, `Themes` | Lists of names or links. |
| `Platforms`, `Owned Platforms`, `Primary Platform` | Available systems, owned systems and the selected system for play. The first two are lists. The last is a single name or link. |
| `Downloaded` | **Downloaded** saves `true` when on and removes the property when off. This is your own record of an installation. |
| `Played On`, `Last Session Date` | A list of distinct session dates and the date of the last session logged. |
| `Time Played`, `Steam Playtime Hours` | Hours recorded in Library and the separate Steam figure. |
| `In Progress Count` | Playthrough counter. Each new run has its own number. |
| `Completion Percentage` | Numeric progress, 0–100. |
| `IGDB Rating`, `IGDB Rating Count`, `Metacritic` | Catalog score, count of ratings and critic score. |
| `HLTB Main`, `HLTB Completionist` | Estimated hours to finish the main game or complete everything. |

## Playlist properties

Open a playlist in **Source mode** to check the folder and medium it uses. With Books set to `Reading`, a new playlist at `Reading/Playlists/Earthsea.md` includes these properties.

```yaml
Type: Playlist
Playlist Kind: Curated
Media Type: Book
Playlist Source Folder: Reading
Playlist Completed: false
```

| Property | Meaning |
| --- | --- |
| `Type` | `Playlist` identifies the list itself. |
| `Playlist Kind` | New Book playlists use `Curated`. Movie, TV and Game playlists use `Explicit`. |
| `Media Type` | `Movie`, `TV`, `Book` or `Game`. Each playlist accepts one medium. |
| `Playlist Source Folder` | Exact vault-relative path to the title folder, including capitalization. Omit the trailing slash and the `Playlists` subfolder. For a game playlist at `Media/Games/Playlists/Weekend.md`, the value is `Media/Games`. |
| `Playlist Completed` | Checkbox for the playlist itself. Marking the list complete leaves each member’s status alone. |

A member book in the example has `Playlists: ["[[Reading/Playlists/Earthsea|Earthsea]]"]`. The links under `## Items` set the order. A link there or in prose alone does not add a member. The embedded Base checks the source folder and the title’s `Playlists` links. Books can be in subfolders. Games must be directly inside the selected Games folder.

The source property and the generated Base filters must agree. Older playlists can identify the source through those filters alone. To restore access after a folder change, [reselect the original collection folder](../setup/folders.md#playlist-folders) and reopen the playlist.

## Writing and generated sections

![The same movie in Reading view with the header, Quick note, Summary and Notes visible](../images/properties-rendered.png)

| Section | What belongs here |
| --- | --- |
| Quick note | Your short comment. Keep the `> [!quick-note] Quick note` line and prefix each content line with `>`. Older notes may use `## Quick note`. |
| Summary | Catalog description or synopsis. Begin a separate callout with `> [!summary]` and a blank line between callouts. Empty summaries and placeholders such as “No overview available.” can disappear in the rendered note. |
| Review, Series review, Season review | Use **Library: Edit review…** on a movie, book or game. Edit a series or season review in Markdown. For an episode, run **Library: Review episode** from its note or season. |
| Notes and Supporting material | Your longer writing, links and sources. Give unrelated writing its own heading outside sections that Library edits. |
| Highlights | Book passages and annotations. **Library: Add book highlight** checks for a duplicate passage before adding one. |
| Rewatches, Rereads, Playthroughs, Episodes | Activity records. Use the logging controls to maintain rows, dates, counts and grades together. |
| Details, credits, artwork and financial information | Imported facts or displays built from the title. Catalog updates can replace selected information. |
| Connections, History and progress displays | Library can assemble these from properties, linked notes and recorded activity. A displayed row may have no corresponding paragraph in the source. |

Keep section headings unique. Two **Highlights** sections, a repeated Quick note or an unfinished code fence can prevent an edit because Library cannot tell where to write. Inspect the source before retrying.

### Library blocks

A `library` code block contains `view`, a view name and, when needed, JSON options. Use straight double quotes in JSON. For example, this block displays the title’s Details at that point in an eligible note.

````markdown
```library
view document-block {"block":"details"}
```
````

Use the exact three-line form at the top level, once per block. Keep the directive on one line with the spacing shown. A duplicate placement can disable the custom position. The following names apply to `document-block` in a saved note.

| Note | Available block names |
| --- | --- |
| Movie | `history`, `details`, `connections` |
| Book | `reading-log`, `details`, `connections` |
| Game | `progress`, `details`, `credits`, `connections` |
| All three TV note types | `summary`, `history`, `details`, `air-dates`, `credits` |
| TV series also accepts | `seasons`, `connections` |
| TV season also accepts | `episodes` |
| TV episode also accepts | `in-season`, `review` |

An existing `## Connections` section takes precedence over a new Connections placement. Older notes can use `view media-stacks` there. Other generated blocks include `view media-chart` for a movie chart and `view tv-episode-review {"episodeNumber":2}` for the second episode’s review in a season. A collection search can use `view media-library-lens {"medium":"book"}`.

In [Note templates](../customize/templates.md), move **Details** to place that section. **Quick note** and **Summary** stay at the top. Use **Show** to hide or reveal each opening callout. Hiding a callout leaves its text in the Markdown file.

## Reading without Library

With Library disabled, Obsidian still reads the properties, Markdown, wikilinks, tables, callouts and local images. Library blocks appear as code. Live headers, generated sections, title actions and Library’s custom Bases views need the plugin. A remote image still needs its source to be reachable.

| Settings → Library | Effect |
| --- | --- |
| **Media pages → Plain view for media notes** | Hides headers and widgets and shows Library blocks as text in Reading view and Live Preview. Your other display choices stay saved. |
| **Media pages → Automatic headers and widgets** | Shows the header and controls on supported notes. On by default. |
| **Media pages → Always show titles in headers** | Displays the title beside the cover even when Obsidian shows the filename. |
| **Media pages → Interactive Library blocks** | On by default. Turn off to see the code for embedded views, including Home and collection pages. |
| **Notes and logging → Markdown only for new media notes** | Off by default. Turn on to create title notes with properties and ordinary Markdown without Library or Bases blocks. Existing notes and indexes stay as they are. |

[Arrange note templates](../customize/templates.md) · [Use title controls](../notes/controls.md) · [Check missing or conflicting information](../help/checkup.md)
