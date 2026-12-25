# Movies

Run **Library: Open Movies** and select a film from **Watched** or another section, or open it from Obsidian’s file explorer. The Movie note holds the film’s catalog details, your review and a record of each viewing. To add a viewing with the note active, run **Library: Log viewing…** in the command palette.

![The Matrix Reloaded note showing two watches, a watch date, a grade and Log rewatch](../images/movies-header.png)

## Movie controls

The full set of controls below applies to movies in `Library/Movies`. In a custom folder, supported notes can offer **Log watch…**, **Log rewatch…**, **Quick note**, **Favourite**, **Edit review…** and **Update info…**. Use **Library: Page actions…** to check the actions available on the current note. For playlist membership, open the [playlist](../library/playlists.md#add-titles-from-the-playlist) and choose **Add titles…**.

| Control | Effect |
| --- | --- |
| Status or **Set status…** | Choose **Index**, **Backlog**, **Queue** or **Watched**. Selecting **Watched** without a completion date opens the watch form. Moving a watched film back to **Queue** keeps its viewing history. |
| **Grade** or the current grade | Set the film’s `Rating` independently of any viewing. Choose **Clear grade** to remove a grade. |
| Heart | Toggle `Favorite` on the film. |
| **Quick note** | Edit the short note near the top of the page. The catalog synopsis appears separately under **Summary**. |
| **Playlist** | View or change this film’s playlist membership. |
| **Stills** | Open the stills picker. When banner editing is available, choose **Change banner…** or **Browse stills…** from the menu. If only banner editing is available the button reads **Banner**. |
| **Log watch…** or **Log rewatch…** | Record one viewing. Library uses existing watch information to choose the form. A menu can show **Log viewing…** while the history is unknown. |
| **More** (three dots) | Open actions for this note, including **Update info…**, **Change poster…** and **Change banner…** for matched films. Run **Library: Page actions…** to see the available actions with the header hidden. |

[Header links](../customize/appearance.md#header-links) use the film’s TMDB ID for **TMDB** and **Letterboxd**, and its IMDb ID for **IMDb**. **Wikipedia** and **Rotten Tomatoes** open a saved page or search by title. Turn on **Metacritic** under **Header links → Movies** to add the same option for Metacritic.

## Log watch and Log rewatch

![Log watch with date shortcuts, viewing source, grade, favourite, review and viewing notes](../images/movies-log.png)

| Field | What to enter |
| --- | --- |
| **Watched** | A date up to and including today. A first watch uses **Default finish date**. The release-date option falls back to today if the full date is unavailable or in the future. A rewatch starts on today. |
| Date controls | Open the calendar or use single arrows for one day and double arrows for seven days. **Today**, **Yesterday** and **Last week** set the date directly. **On release** appears for a verified release day through today that differs from the other choices. |
| **Watched on** | Optionally record a [service, format or theater](#watched-on) for this viewing. Choose **Service or format** to fill in **Name** or **Theater** to select a venue. |
| **Grade** | Leave **No grade** selected to log without a grade, or choose A through D with plus or minus variants, or F. A rewatch grade belongs to that viewing. |
| **Favourite** | Starts with the film’s current heart setting. Saving changes the film itself. |
| **Review** | Appends writing to the film’s Review section and clears a matching review reminder. Leave empty to keep the existing review. |
| **Viewing notes** | Enter details about this screening. When the one-line hint appears, use up to 280 characters of plain text without links. Use **Review** for longer writing. |

Choose **Save** to record the viewing. When you start from a month in the Movies timeline, the date starts blank. Choose a day in that month no later than today. You can still choose a source or add a theater.

For a custom Movies folder, open the movie and use **Log watch…** or **Log rewatch…**. The compact form has **Watched**, **Grade**, **Watched on** and **Viewing notes**. Keep viewing notes to one line of plain text, up to 280 characters, without links. To log a past month, enter the full date here. The month shortcut requires the standard Movies collection.

To change existing review text without logging a viewing, run **Library: Edit review…**. **Save** replaces the review text and keeps the watch status. A nonempty review sets `Review Added: true`. Clearing the text leaves that property unchanged. If you close a changed draft, **Keep editing** returns to the form and **Discard changes** drops the draft.

## Watched on

Use **Watched on** when you [add a watched movie](../import/add.md#add-movie), log a watch or rewatch, or answer [Have you seen these?](../library/catch-up.md#movies--have-you-seen-these). A watch started from a theater can have that venue selected already.

| Choice | What to do |
| --- | --- |
| **Not recorded** | Leave this selected to save without a source. You still need a watch date. |
| **Service or format** | Enter a plain name such as `Blu-ray` in **Name**. Use one line without square brackets or a vertical bar. A single dash is reserved for an empty value. |
| **Theater** | Use **Choose a theater** to select a saved note. Check its path if names repeat. Choose [Add theater…](#add-theater) for a new venue, including when you see **No saved theaters yet.** |

Changing the choice can clear the name or venue in the draft. Check the selection before saving. A rewatch has its own source and leaves earlier viewings intact.

### Recent names

![The Name field with a saved Blu-ray suggestion and its Forget button](../images/watch-reused.png)

After a confirmed save, Library remembers the service or format name in this vault on this device. Undoing the viewing leaves the suggestion available. The list starts empty, survives a restart and does not sync or scan older notes. Typing part of a name shows up to three matches, most recent first. Matching ignores capitalization. Saving the same name again moves it to the top and uses the latest spelling.

Select a suggestion to fill **Name**, then edit it if needed. Nothing is selected automatically. Use **Tab** to reach a name or its **×** button and press **Enter** or **Space** to activate it. **Forget** removes that suggestion immediately and leaves the current field and saved viewings unchanged. Saving the name again brings it back.

## Where viewings are saved

On a first watch, Library sets `Status` to `Completed`, shown as **Watched**, and saves `Date Completed`. A grade, source and viewing note normally go in `Rating`, `Theater` and `Viewing-Notes`. Older notes can use `Viewing Notes`. If the film already has undated personal details, Library can put the new viewing in a separate row to preserve them.

![Rewatches table with dates, grades, viewing sources and notes](../images/movies-history.png)

The **Rewatches** table includes the first dated watch and later viewings, newest first. Two viewings on the same day get two rows. The `Rewatches` property lists dates and `TimesCompleted` counts viewings. `Date Completed` records the date just submitted, even for a backdated entry. The original title grade and first source stay in place.

In a default movie note, logging places the table with your viewing notes, before **Details** or the next catalog section. On the next log, Library can also move an old end-of-note table when it recognizes the original interactive layout. If it can’t distinguish that layout from a custom one, the existing table stays in place. A History block in a note takes precedence. To move a table yourself, use [Arrange → Choose existing notes…](../customize/templates.md#select-and-compare-files) and review the preview. Opening a note alone doesn’t change its Markdown.

For example, logging a rewatch with **Grade** set to **A** on a film rated **A−** adds an **A** row. The header still shows **A−**. For a single dated watch, **Quick actions…** → **Watched** saves a date change immediately. This field cannot rewrite a Rewatches table or choose between two events with the same date. To reverse the last Library save, choose **Undo** in the notice or run **Library: Undo last change**. If Library reports that watch history needs review, compare the dates and counts in Properties with the table before logging again.

## Add theater

Choose **Watched on** → **Theater**, then **Add theater…** beside the theater picker. You can also select an existing note marked `Type: Movie Theater` or `Type: movie-theater` without moving it.

![Add theater showing the search disclosure, selected result, New note path and Create theater button](../images/movies-theater-search.png)

1. Enter a theater name or city. Choose **Search** or press **Enter** to send the query to OpenStreetMap’s Nominatim service. Overpass may look up nearby theaters. **© OpenStreetMap contributors** opens the attribution page.
2. Select a result by name and address. For an existing match, check the address or path and choose **Use theater**. **Cancel** returns to the viewing form with your prior choice.
3. For a new venue, check **New note** for the full path under the selected Movies folder’s `Theaters` subfolder. **Create theater** saves a separate Markdown note and selects it on the viewing form. If another note occupies the path, check the existing file before trying again.
4. Check the date and selected theater, then save the viewing. If the venue changed, choose it again. Saving a viewing writes the link in the movie note. It does not search maps or edit the venue. Canceling or undoing the viewing keeps a separately created theater.

![Theater note showing visit and film counts, Seen here and Log a watch here](../images/movies-theater-shelf.png)

From a theater note, choose **Log a watch here** → **Choose a film** to select a Movie already in the library. The venue is preset. Where offered, **Back** returns to the film picker and keeps the draft for that film. **Seen here** lists films by their latest visit. Open a poster to read its Movie note. The visit count includes repeat screenings. **Open in maps** sends the saved address to Apple Maps.

## Details, Box office and Credits

**Details** lists the release date, US release type, runtime in minutes, genres and TMDB rating out of 10 where available. Select a linked genre to open Add movie with that genre selected. **Box office** can include production budget, worldwide gross and dated domestic and worldwide figures in US dollars. **Awards** lists recorded nominations and wins. **Credits** groups the cast and their roles, crew and companies. Select **Update info…** to check the matched TMDB record and preview changes before saving.

[Update catalog details](../import/updates.md) · [Choose artwork and stills](../import/artwork.md) · [View title history](../library/history.md)
