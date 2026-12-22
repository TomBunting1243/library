# Search

Open Obsidian’s command palette and run **Library: Search** to find a title across Movies, TV, Books and Games. Type part of a title or a creator’s name. Select a result to open its note.

![Library Search finds the 2019 film Little Women](../images/search-whole.png)

## Which search should I use?

| Where | What it searches | Example |
| --- | --- | --- |
| **Library: Search** | Existing titles across the four collections. Start with `kind:` to use filters. | `kind:movie director:"Greta Gerwig"` |
| **Search** in a collection | The **Search** section of one collection. Filter, sort, group, copy or save matches. | In Movies, enter `director:"Greta Gerwig"`. |
| **Library: Add movie**, **Library: Add TV**, **Library: Add book**, **Library: Add game** | Look up a title to add. Choose **TMDB**, **Search** for books, or **IGDB** to query a catalog. **Coming soon** shows upcoming movies, shows or games. **Library** selects existing notes. | In Add movie, enter `Little Women year:2019` on **TMDB**. |

The first two searches use titles in your [selected media folders](../setup/folders.md). Movies and Games use notes directly in their folders. Books include subfolders. TV searches show notes, leaving out seasons and episodes. Searching leaves title notes unchanged. Remote covers can load as results appear. Catalog searches can send text and filters to the selected service. See [Add media](../import/add.md) for sources, selection and destinations. Use Obsidian’s own Search to find words in reviews, highlights or other note text.

## Library: Search

With the field empty, the first group contains up to five recently opened titles. The second adds up to ten titles in **Watching**, **Reading** or **In Progress**, ordered by recent activity. The active note and duplicates are omitted from these suggestions.

| Control | Effect |
| --- | --- |
| Search field | Updates the list as you type. Clear the text with **×** to return to recent titles. |
| Result | Shows the cover or medium icon, title, year when available, medium and status. Movies can show the first director. Plain searches can show the parent folder to distinguish identical titles and years. |
| **↑** and **↓** | Move the selection. |
| Click, tap or **Enter** | Open the selected note. **⌘ Enter** on Mac or **Ctrl Enter** on Windows opens it in a new tab. |
| **Show all … in Library** | Expand beyond the first 20 results. **Show … results so far** indicates indexing is still in progress. **Show first 500 in Library** is the limit. Narrow the query to reach other matches. |
| **Esc** | Close Search. |

Plain text ranks an exact title first, then titles beginning with the query, then titles whose words begin with all the terms. More recently modified notes win ties. If every term has at least three characters, Library also checks the beginnings of words in director, creator, author, developer and cast names. It checks up to four entries per credit and three for cast. Title matches come first.

For an exact credit, start with the medium. `kind:movie cast:"Florence Pugh"` searches the full stored cast list. A plain `Pugh` search can miss a credit below the first three. [Search syntax](syntax.md) lists the fields for each collection.

### Link a title while writing

Type `@` followed by at least two characters in ordinary note text. Type `@Gerwig` to find films by that director, for example. Choose from up to eight results to replace the typed text with a link to the **title note**. The link uses the file path and displays the title. The creator’s name is a lookup term. Undo the insertion with the editor’s **Undo** command.

Start after a space or at the beginning of a line. Library skips code, existing links and email addresses. Suggestions use the same collection folders as **Library: Search**. A result whose path or title cannot form a valid link can still open in **Library: Search**.

## Collection Search

Choose **Search movies**, **Search TV shows**, **Search books** or **Search games** on the collection index. The search window shows titles from that collection. If your index also has an embedded search block, use [collection section commands](../reference/settings.md#collection-section-commands) to jump to it. The standard block sits under `## Lenses` in Source mode; a [custom index](../library/collections.md#jump-to-a-section) can use `## Search`. The number beside the collection name shows the matching titles and the total, such as **2 of 12**. A single number means all titles match.

![Greta Gerwig filter shows Little Women and Barbie, with Little Women in the preview](../images/search-collection.png)

### Search and filter

| Control | Effect |
| --- | --- |
| **Search and filter** | Type words or [field filters](syntax.md). The collection supplies the medium. Leave out `kind:`. With filters applied, the field shows a shorter hint such as **Filter movies**. **⌘ F** or **Ctrl F** inside the panel selects the field text. |
| **Saved searches** and **Recent** | Focus an empty field with no filters. Selecting a name or query replaces the current words and filters. Opening a match records a valid nonempty query locally for this vault and collection. Library keeps six recent queries and offers up to three, skipping duplicates of saved searches. |
| Field and value suggestions | Choose a field to insert its key. Type part of a value to narrow the suggestions, or choose a numerical preset. **↑** and **↓** select a suggestion, **Enter** accepts it and **Esc** dismisses the list. **Tab** moves to the next control. |
| **Space** after a complete filter | Moves the filter below the field. Plain words stay in the field. **Enter** also applies the query and opens the note if just one result remains and no suggestion takes precedence. |
| **×** on a filter | Removes that filter. **Backspace** at the beginning of the field removes the last applied filter. |
| **Clear** or **Clear filters** | Removes filters and keeps plain words. Erase the remaining text to show the entire collection. **Clear search** appears when words alone produce no matches. |
| **Save or export…** | Save a named search, make a playlist or use the results in a note. See [Save or export search](saved.md). |

### Filters

Desktop shows menus and switches below the field. On mobile, open **Filters**. Its count covers active filters represented in that menu. Other typed filters remain visible above it.

| Collection | Menus | Switches |
| --- | --- | --- |
| Movies | **Status**, **Genre**, **Decade**, **Director**, **Grade**, **Playlist** | **Favourite**, **Watched**, **Oscar winner** |
| TV | **Status**, **Genre**, **Network**, **Decade**, **Airing**, **Grade**, **Playlist** | **Favourite** |
| Books | **Status**, **Author**, **Genre**, **Decade**, **Playlist** | **Favourite**, **In progress**, **Reviewed**, **Readwise** |
| Games | **Status**, **Platform**, **Genre**, **Franchise**, **Decade**, **Mode**, **Playlist** | **Favourite**, **Played**, **On Steam** |

In Books or Games, type `status:Wishlist` to find titles you want to get. This also finds existing entries when the [Wishlist setting](../reference/settings.md#collections) is off.

To filter by a single playlist when its menu is hidden, type `playlist:"Weekend adventures"` in **Search and filter**. Use the [playlist name for your collection](syntax.md#playlist-names).

A menu appears when at least two values are available or the field is active. Each count includes the other filters and ignores selections in that menu. A movie with two genres contributes to both counts. Desktop hides unused switches with no matches.

| Menu action | Effect |
| --- | --- |
| Choose a value | Include it. Choose another in the same menu to accept either value. Choose a checked value again to remove it. |
| **Exclude…** | Reopens the menu for exclusions. Choose a value to omit it. **Option** or **Alt** while choosing a value also excludes it. A minus icon marks an exclusion. |
| **Include instead…** | Return to the inclusion menu. |
| **Search … values…** | Appears for more than 24 values. Inserts the field key so you can type a value beyond the first 24. |
| **Clear** followed by the field name | Remove the applied selections for that field. |
| Switch | Press once to require the condition, again to exclude it and a third time to remove the condition. For example, **Watched** changes to **Not watched** on the second press. |

### Numeric suggestions

Type a field such as `length:` to see its presets. Choosing one inserts the filter. The game length presets overlap because each of the first three sets only a maximum.

| Collection | Presets and filters |
| --- | --- |
| Movies | **Under 100 minutes** `runtime:<100`, **Under 2 hours** `runtime:<120`, **Over 2½ hours** `runtime:>150`, **Rotten Tomatoes 90%+** `rt:>=90` |
| TV | **Miniseries** `seasons:1`, **Five seasons or fewer** `seasons:<=5` |
| Books | **Under 300 pages** `pages:<300`, **Doorstoppers** `pages:>600` |
| Games | **Rated 85+** `rating:>=85`, **Metacritic 90+** `metacritic:>=90`, **Barely touched** `hours:<2` |
| Game length in hours | **Evening** `length:<=5`, **Weekend** `length:<=15`, **A few weeks** `length:<=40`, **Long** `length:>40` |

### Results and preview

**Posters** shows a grid by default on desktop. **List** is the mobile default. Both open a note with one click or tap. Scroll for more matches. On desktop, move the pointer over a result to preview the cover, title, year, available facts and up to 500 characters of the description. Click the description to expand or collapse it. Linked facts can open their notes.

With suggestions closed, press **↓** in the field to enter the results. Use **↑** and **↓** to move between rows and **←** and **→** to move between posters. **↑** above the first row returns to the field. **Enter** or **Space** opens the active result.

### Sort, group and copy

Open the **↑↓** button beside the view controls. The initial order is **Recently added**, newest first, with **No grouping**. Library remembers view, order and grouping locally by collection. Compact and desktop layouts keep separate view choices.

| Collection | Other sort choices | Group choices |
| --- | --- | --- |
| Movies | **Title**, **Year**, **Grade**, **Rotten Tomatoes**, **Runtime** | **Group by status**, **Group by decade**, **Group by genre**, **Group by director** |
| TV | **Title**, **First aired**, **Seasons** | **Group by status**, **Group by network**, **Group by decade** |
| Books | **Title**, **Author**, **Year**, **Pages** | **Group by status**, **Group by author**, **Group by decade** |
| Games | **Title**, **Release year**, **IGDB rating**, **Metacritic**, **Length**, **Hours played** | **Group by status**, **Group by platform**, **Group by franchise**, **Group by decade** |

Choose **Ascending** or **Descending** for a named sort. Selecting the same sort again changes direction. Years, dates, scores, seasons and hours played start highest or latest first. **Grade** starts at A+, **Runtime**, **Pages** and **Length** start shortest first, and titles and authors start alphabetically. Missing values sort last. Groups use the first value for a multiple credit or genre. Games use the primary platform first. **No grouping** restores one list.

If you previously sorted TV by **Last watched**, that order now appears as **Last watched (imported)**. It uses imported watch dates stored in your notes. Once you choose another sort, the imported option disappears.

| Action | When available |
| --- | --- |
| **Copy as list** | With results, copies every match in display order to the clipboard, one title per line with its year when available, such as `Little Women (2019)`. |
| **Copy with grades** | Requires at least one graded result. Adds the grade where available, as in `Little Women (2019) · A-`. Ungraded titles stay in the list. **Try again** retries a failed copy. |
| **Remove “…”** | Appears for each saved name matching the current query. Removes that saved search and leaves the title notes intact. |

## Search from a title note

Click an underlined fact in the title header to open a filtered collection over the note. For a credit that links to an existing note, the name opens that note and the adjacent magnifying glass runs the search. A name without a resolved link runs the search directly. The search uses the displayed name, including any link alias.

![Searchable year, director, runtime and Rotten Tomatoes score on 10 Things I Hate About You](../images/search-header.png)

| Fact | Matches |
| --- | --- |
| Year | Same medium and year. For TV, select the first air year beside the title. A span such as `2016–2020` is plain text. If the heading is hidden, a single year in the facts still opens Search. |
| Director, TV creator, network, author or developer | Same credit in that role. The header can show two directors, creators or authors, one network or one developer. |
| Movie runtime | Within 15 minutes either way, down to a minimum of one minute. **1h 37m** selects 82 through 112 minutes. |
| Movie Rotten Tomatoes percentage | The same ten-point band. **72%** includes 70% up to but excluding 80%. The last band includes both 90% and 100%. |
| Grade in **Review** | Same personal grade for that medium. The grade menu in the header edits the grade. |

Edit or remove the filters as in collection Search. Open a result to go to its note or press **Esc** to return without opening a title.

## Missing results

**Indexing your library…**, **Indexing…** or a count ending in **so far** means Library is still reading notes. **No library match** means the current query returned no titles. Try a shorter title prefix, check that `kind:` comes first for a whole-library filter, or remove one filter at a time. If the collection reports **Folder unavailable** or an empty folder, check [Library folders](../setup/folders.md).

[Field names and operators](syntax.md) · [Save a search or export results](saved.md) · [Search for connections between titles](connections.md)
