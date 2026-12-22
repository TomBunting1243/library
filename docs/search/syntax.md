# Search syntax

Use field filters to match credits, dates, grades, status and other properties. In Obsidian’s command palette, run **Library: Search** and begin with `kind:`. In a collection’s **Search** field, start directly with the filter.

| Where | Query for movies lasting 82 through 112 minutes |
| --- | --- |
| **Library: Search** | `kind:movie runtime:82..112` |
| **Search** in Movies | `runtime:82..112` |

Click **1h 37m** in the *10 Things I Hate About You* header to apply the same range.

![Runtime filter from 82 through 112 minutes with four matches out of twelve movies](../images/syntax-runtime.png)

## Scope and text

In **Library: Search**, use `kind:movie`, `kind:tv`, `kind:book` or `kind:game` as the first term. Combine media without spaces, as in `kind:movie,tv year:2020`. Library applies the remaining query separately to each collection and returns them in the order listed. Use fields that both collections understand. `kind:book` alone lists indexed books, subject to the 500-result limit.

Without a leading `kind:`, whole-library Search matches the beginnings of title and credit words. `director:` alone does not turn that mode on. In a collection, or after `kind:`, each plain word can occur anywhere in the following text. All words must occur, in any order. Quoting plain words does not require an exact phrase.

| Collection | Plain words search | Example |
| --- | --- | --- |
| Movies | Title, director, cast | `gerwig year:2019` |
| TV | Title, creator, network | `hbo status:Watching` |
| Books | Title and author from `Author`, falling back to `Authors` | `didion` |
| Games | Title, franchise, developer | `nintendo status:backlog` |

For books, Search and `@` suggestions use `Author` first. If that property is absent, they use `Authors`. The **Author** sort and **Group by author** use the first credit from the same property.

A plain surname can match part of a name. A field requires a complete value. For a book credited to Joan Didion, use `didion` or `author:"Joan Didion"`. `author:didion` matches the complete author name `Didion`.

## Operators

Type the field name, a colon and its value together. Field names and text comparisons ignore case and common accent marks. These examples use collection Search.

| Input | Meaning |
| --- | --- |
| `status:Queue genre:Drama` | Require both conditions. Spaces between filters mean AND. |
| `genre:Drama,Comedy` | Match either genre. Commas give alternatives for names and categories. |
| `genre:Drama genre:Comedy` | Require both genres on the same title. |
| `-genre:Horror,Thriller` | Exclude anything with either genre. A leading minus applies to the whole filter. It does not exclude a plain word. |
| `playlist:"Film club"` | Match one value containing a space. Use straight double quotes around each value with spaces or literal commas, as in `developer:"A, Inc."`. Inside quotes, write `\"` for a quote and `\\` for a backslash. |
| `year:1999` or `year:=1999` | Equal to a number. |
| `year:>1999` or `year:>=1999` | After 1999 or starting in 1999. |
| `pages:<300` or `pages:<=300` | Fewer than 300 pages or at most 300 pages. |
| `year:1990..1999` | Inclusive range. `year:1990s` expands to the same range. |
| `hours:>=1.5 hours:<3` | Combine lower and upper bounds. Use decimal numbers without unit suffixes. |
| `is:favorite` or `has:favorite` | Require a true yes/no field. `favorite:yes`, `favorite:true`, `favorite:1` and `favorite:y` also work. |
| `-is:favorite` | Exclude favourites. Equivalent to `favorite:no`, `favorite:false`, `favorite:0` or `favorite:n`. |

A missing number fails a positive comparison. `-runtime:>=120` therefore includes movies with no runtime, while `runtime:<120` requires a known runtime. Use two comparisons for a half-open interval. `rt:>=70 rt:<80` includes 79.5% and excludes 80%.

![Three movies with Rotten Tomatoes scores of at least 70% and below 80%](../images/syntax-score.png)

There is no general `OR`, grouping with parentheses, wildcard or regular expression operator. Numeric fields take one value or range per filter. `is:` and `has:` work only with yes/no fields. `has:grade` cannot test whether a grade exists.

Unknown keys stay in the text search. `title:`, `sort:` and `group:` are not Library filters. Use plain title words and the **Sort, group and copy** menu. To search literally for text that looks like a filter, quote the entire term, as in `"status:Queue"`. Collection Search checks unfinished quotes and incomplete recognized filters when you press **Enter** or choose **Save or export…**.

## Fields in all four collections

The first column gives the field followed by any alternative spellings. Use any one spelling. The examples below omit the whole-library prefix.

| Field and aliases | Value | Example |
| --- | --- | --- |
| `status` | Stored status, including the values below | `status:Queue,Backlog` |
| `genre`, `genres` | One full genre. Books also accept `category` and can use stored categories. | `genre:"Science Fiction"` |
| `year` | Movie release, first TV broadcast, book publication or game release year | `year:>=2000` |
| `decade` | Decade label ending in `s` | `decade:1980s,1990s` |
| `grade` | Personal letter grade stored in `Rating` | `grade:A+,A,A-` |
| `playlist`, `list` | Playlist name | `list:"Film club"` |
| `favorite`, `favourite`, `fav` | Favourite flag | `is:fav` |

Use `A+`, `A`, `A-` through `D+`, `D`, `D-`, or `F`. Type the regular hyphen in a minus grade. Grades accept lists of exact values. Numeric comparisons are for scores such as `rt` or a game’s `rating`.

### Playlist names

Use `playlist:` or `list:` with the name of a playlist. For example, in **Library: Search**, enter `kind:game playlist:"Weekend adventures"`. In Games, enter just `playlist:"Weekend adventures"`.

- Movies and Books read the names in the title’s `Playlists` property.
- TV and Games follow the links in `Playlists`. Use the playlist filename without `.md`, even if the link displays a different name. Search looks directly in `Playlists` under the selected TV or Games folder. The default TV playlist folder is `Library/TV/Playlists`. An older playlist in `Library/Video Games/Playlists` can also match when its `Playlist Source Folder` names your current Games folder.

If a title is missing, [check the membership link](../library/playlists.md#membership-and-base-views). A link under `## Items` alone does not put a title in the search results.

### Status values

All four collections use `Queue`, `Backlog`, `Index` and `Completed`. **Watched** on a movie and **Finished** on a show, book or game correspond to `status:Completed`. TV also uses `Watching`, Books use `Reading` and Games use `"In Progress"`. For a game in progress, enter `status:"In Progress"`. To find shows you are watching, use `kind:tv status:Watching`. The `airing` filter describes the show’s broadcast status. [Sync release dates](../library/collections.md#sync-release-dates) can change an older status such as `Upcoming` to `Backlog`, which changes the results of saved status filters.

Books and Games also support `Wishlist`. In **Library: Search**, enter `kind:book,game status:Wishlist` to find both. In either collection, use `status:Wishlist`. Turning off [Wishlist for books and games](../reference/settings.md#collections) leaves existing matches available.

### Names and creator links

The filter reads a linked credit’s displayed name. With `[[People/Gerwig|Greta Gerwig]]` in `Director`, type `director:"Greta Gerwig"`. A link without an alias uses the last part of the note path. Game platforms use the target note’s name even if the link has an alias.

| Collection | Typed credit | Other names for the field |
| --- | --- | --- |
| Movies | `director:"Greta Gerwig"` | `dir`, `by` |
| Movies | `cast:"Florence Pugh"` | `starring`, `actor`, `with` |
| TV | `creator:"David Simon"` | `by`, `created` |
| Books | `author:"Joan Didion"` | `by`, `writer` |
| Games | `developer:"Valve"` | `dev`, `studio` |

For the same search from a note, click the credit or its magnifying glass in the [title header](search.md#search-from-a-title-note). The movie header offers the director. Use `cast:` for an actor.

## Movies

`director:"Greta Gerwig" runtime:>90 rt:>=70` finds movies directed by Greta Gerwig that run longer than 90 minutes and have a saved Rotten Tomatoes score of at least 70%. Movies without a saved score are excluded.

| Field and aliases | Meaning | Example |
| --- | --- | --- |
| `runtime` | Minutes | `runtime:<120` |
| `rt`, `tomatometer` | Rotten Tomatoes percentage on a 0–100 scale | `rt:>=90` |
| `rating`, `rated` | Aliases for the personal grade | `rated:B+` |
| `watched`, `seen` | Completed status, a positive watch count or recorded watch dates. A requeued movie can still count as watched. | `status:Queue -is:seen` |
| `oscar`, `oscars` | A nonempty Academy Award Wins list or an affirmative flag | `is:oscar` |

## TV

| Field and aliases | Meaning | Example |
| --- | --- | --- |
| `network`, `net`, `channel` | First network | `net:HBO` |
| `airing` | Airing Status from the show, separate from personal status | `airing:"Returning Series"` |
| `seasons` | Total Seasons | `seasons:<=5` |
| `rating` | Alias for the personal grade | `rating:A-` |

The **Miniseries** suggestion applies `seasons:1`. It includes any show with one recorded season.

## Books

| Field and aliases | Meaning | Example |
| --- | --- | --- |
| `pages` | Total pages | `pages:300..600` |
| `reviewed` | The Reviewed flag on the note | `-is:reviewed` |
| `highlights`, `readwise` | Readwise Sync Status is `mapped`. This tests the mapping, regardless of highlight count. | `has:highlights` |
| `started` | Positive progress or current page and a status other than Completed | `is:started` |

Use `grade:` for a book’s personal grade. A book can have `status:Reading` before it has any progress.

## Games

| Field and aliases | Meaning | Example |
| --- | --- | --- |
| `platform`, `on`, `platforms` | Any entry in Platforms or Primary Platform | `on:PC` |
| `mode`, `modes` | Game Modes | `mode:"Single player"` |
| `franchise`, `series` | Franchise name | `series:"Half-Life"` |
| `rating`, `score`, `igdb` | IGDB score out of 100 | `rating:>=85` |
| `metacritic`, `mc` | Metacritic score out of 100 | `mc:>=90` |
| `length`, `hltb` | Main story estimate in hours from HLTB Main | `length:<=15` |
| `hours`, `played` | Time Played in hours, falling back to Steam Playtime Hours | `played:>=10` |
| `started` | Positive playtime | `-is:started` |
| `steam` | A Steam App ID is present | `is:steam` |

`grade:A` matches your own grade. `rating:>=90` uses IGDB. Zero playtime counts as missing for numeric comparisons, so `hours:<2` finds games with recorded nonzero playtime below two hours. Use `-is:started` for games with no recorded playtime.

## Older note properties

Older saved searches can filter by imported movie download status, media server availability, or whether you started a show or caught up with it. These filters still check the original properties in your notes. They stay out of suggestions and make no service requests. A filter marked **(imported)** refers to that stored information, which may be out of date.

## Catalog fields in Add

The **Library** source in Add uses the collection fields above. Catalog sources use their own fields. A catalog may return only a page of matches. Local filters can narrow the rows returned, so a zero count need not describe the entire catalog.

### TMDB and IGDB

| Source | Fields and aliases | Meaning |
| --- | --- | --- |
| Both | `year`, `decade`, `genre` or `genres` | Release year or first air year, decade, genre |
| Both | `library` or `status`, `is:new` | Match a local status or show titles without a library match. Movies also accept `is:missing`. |
| TMDB movies and TV | `rating` or `score`, `language` or `lang` | TMDB score out of 10 with at least 25 votes in the results, original language such as `lang:French` |
| TMDB movies | `runtime`, `tmdb` | Minutes when available, and an alias for `rating` |
| TMDB TV | `country` | First origin country code, as in `country:GB` |
| IGDB | `platform`, `on`, `platforms` | Platform abbreviation or name. IGDB platform and genre filters allow partial matches. |
| IGDB | `kind`, `category`, `type` | `"Main game"`, `DLC`, `Expansion`, `Bundle`, `"Standalone expansion"`, `Remake`, `Remaster`, `"Expanded game"` or `Port` |
| IGDB | `rating`, `score`, `igdb` | Rounded score out of 100 with at least five ratings |

On TMDB, title words request a title search. An exact year can travel with the title. Other filters narrow the results. With filters alone, TMDB can use Discover. For example, `genre:Drama rating:>=7` requests dramas with at least 200 votes and a score of at least 7. A movie’s runtime may be missing from a title search. On IGDB, `kind:Remake` filters game categories. In whole-library Search, `kind:game` selects the Games collection.

### Book Search in Add

**Search** sends title words and filters to Open Library. Use `author` or `by` for an author, `publisher` for a publisher and `category`, `genre` or `genres` for a subject. For example, `author:"Joan Didion" publisher:Knopf` searches for works by that author with a matching publisher.

A work can have many editions. Enter an ISBN alone to look for one edition. Use the **Library** source to filter your notes by page count, publication year, grade or reading progress.

[Search controls](search.md) · [Add media](../import/add.md) · [Save or export search](saved.md)
