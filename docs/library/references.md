# People and theaters

Open a linked person in a movie or TV note, or a theater in a movie’s watch history. To see the controls in Reading view and Live Preview, go to **Settings → Library → Media pages**. Turn on **Automatic headers and widgets** and leave **Plain view for media notes** off. You can still read and edit the Markdown with the controls hidden.

## Create a person note

In **Movies**, choose **New → New person**, enter **Person’s name** and select **Search TMDB**. You can also select a missing People link in the credits of a movie or show in your selected collections. A link to an existing profile opens the note. An external TMDB link can open the website.

1. For a new profile, connect [TMDB](../setup/services.md). In **Look up this person on TMDB?**, check the name or ID and destination. Choose **Look up on TMDB** to send the query. **Cancel** stops before the lookup.
2. If several people match, **Choose a person from TMDB** lists up to 20 candidates. Compare names, departments and TMDB IDs. Select a person or press Esc to cancel.
3. In **Create person note?**, review the match, the note path in `Library/People/` and the folders used for movie and TV credits. Credits for unassigned collections stay as plain text.
4. Choose **Create note**. **Undo** can remove the unchanged new note. If the path is occupied, check the existing note before trying another name.

Creating a profile leaves your movie and TV collections unchanged. The note includes **Notes**, **In My Library**, **Filmography** and a biography when available. **Wikipedia search** opens a browser search for the name.

## Person profiles

To make a profile by hand, create a note directly in `Library/People/`, name it after the person and set the `Type` property to `person`. The header uses the filename, `Photo` or `Cover`, and `Description` or `KnownFor`. **Wikipedia**, **IMDb**, **TMDB** and **Open Library** open external pages when the relevant links or identifiers exist.

**In your library** shows movies and shows in the selected collections that link to this person, newest year first. Select a cover to open its note. When more than 40 titles match, **Show all** displays the total and reveals the remaining titles.

![Person profile with the More menu open](../images/references-person.png)

## More

Select the ellipsis on the person’s header.

| Menu item | Action |
| --- | --- |
| **Also known as…** | Enter a name in **Another name for …**. Select **Also known as …** to append it to `aliases`. Esc cancels. Existing links and the filename stay in place. |
| **Add from Wikipedia** | Looks up a page without a saved Wikipedia link, description, known-for line or Profile heading. |
| **Refresh from Wikipedia** | Runs the same lookup when any of those details are present. |
| **Refresh from TMDB** | Sends the saved `tmdb_id` to TMDB or searches TMDB by filename. Updates available profile properties, including dates, birthplace, department, photo and identifiers, and refreshes unchanged generated biography and credit sections. |
| **Delete page…** | Opens **Delete note?**. **Delete** moves this file to the trash. **Cancel** or Esc keeps it. |

![Another name for a person with the proposed alias ready to select](../images/references-alias.png)

The Wikipedia actions send the displayed name to English Wikipedia. A clear match can save immediately. Otherwise, use **Which …?** to choose among the search results or Esc to leave the page unchanged. Library can update `Description` and `Wikipedia` and fill `Cover` when both `Photo` and `Cover` are empty.

The introduction and source link go under `## Profile`. A refresh can replace that section up to the next level-one or level-two heading. Keep personal writing under a separate heading such as `## Notes`. **Undo** reverses an alias or profile change if the note still matches the saved version.

## Theaters

Open a linked theater note. Library recognizes `Type: Movie Theater` and `Type: movie-theater`. Library reads watch history from movie notes directly in your selected Movies folder. It counts visits and distinct movies separately. A dated viewing counts as a visit when the source links to the theater note. Plain service or format text does not count. A wikilink with only the venue name must identify one theater. Use a link to the specific theater note when names overlap. **Seen here** lists each movie with its latest visit date. Select a poster to open the movie. **Open in maps** sends the saved address to Apple Maps when an address is available.

![Theater page showing visit and film counts, Log a watch here and Seen here](../images/references-theater.png)

**Log a watch here** opens **Choose a film**. Type part of a movie title in the selected Movies collection and check the year and **Watched** or **Unwatched** label. Select a movie to open its log with the theater filled in. When available, **Back** returns to the film picker. Saving the watch updates the movie and its appearance under **Seen here**.

### Add theater

In [Watched on](../notes/movies.md#watched-on), select **Theater**, then **Add theater…**. This also works when no theaters are saved. Enter a theater name or city. **Search** sends it to OpenStreetMap’s Nominatim service. Overpass may look up nearby theaters. [Choose a result](../notes/movies.md#add-theater) and check the address. For a new venue, check the path beside **New note**. **Use theater** selects an existing venue. **Create theater** saves a new note under `Theaters` in your selected Movies folder. Both return you to the viewing form.

![Add theater with a selected result, destination and separate theater save notice](../images/references-theater-add.png)

If Library can’t confirm creation, check the `Theaters` folder before creating another note. If the note exists, select the result again, check the path and choose **Use theater**. Your viewing stays in the form until you save it.

Save the viewing to link the movie to that theater. If you cancel the viewing or undo it later, a separately created theater stays in the vault.

[Movie notes and watch controls](../notes/movies.md) · [Add a catalog title](../import/add.md) · [Connections between titles](../search/connections.md)
