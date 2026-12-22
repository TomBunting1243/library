# Connections

Open a movie, TV show, book or game in Reading view or Live Preview. **Connections** groups related titles already in your library. Look for the section placed by the note layout, or check **Crew** for movies, **Production** for shows, **Details** for books and **Developers** for games.

![Barbie under More from Greta Gerwig on the Little Women note](../images/connections-rows.png)

| Note | Automatic groups |
| --- | --- |
| Movie | First two directors, first person in `Starring`, year |
| TV show | First two names in `Created By`, first network, first air year |
| Book | First two authors, publication year |
| Game | First franchise, release year |

Each group includes other titles with that value in the [selected folder](../setup/folders.md) for the same medium. A title can appear in several groups. Empty groups disappear. Choose a title to open its note.

## Layout and order

**Cards** is the default and shows up to 24 titles per group before expansion. **Table** shows **Title**, **Year**, **Status**, **Grade** and **Views**, **Reads** or **Attempts**. It initially shows five rows per group. **See all** with the count expands a group and **Show less** collapses it. Library remembers the Connections layout on this device.

Open **Connections options** (•••) to sort the automatic groups in this view. **Your grades first** is the default. **Most watched**, **Most read** or **Most played** puts the highest count first. Games use `In Progress Count` for attempts. **Newest first** orders by year and **Title** orders alphabetically. The **Pinned** group retains its manual order.

## Pin or hide a title

![Pin a title picker filtered to Greta Gerwig shows Barbie](../images/connections-picker.png)

Choose **Pin a title…** under **Connections options**, or directly in an empty Connections section. Pick a note to place it in **Pinned** above the automatic groups. To pin across collections, both titles must be in their respective default folders and both folders must still be selected. The full picker accepts search syntax such as `kind:movie director:"Greta Gerwig"` and checks up to 500 search results for eligible notes. In a custom media folder, the picker lists eligible titles from that library. **Hide a title…** offers titles currently in the groups.

Use a card’s context menu or **More** (•••) on a table row for individual changes.

| Action | Effect on this page |
| --- | --- |
| **Pin to this page** | Moves the title out of automatic groups and into **Pinned**. |
| **Move up**, **Move down** | Moves a pin one place when there is room. On desktop you can also drag pinned cards with a mouse. |
| **Unpin from this page** | Removes the pin. Matching automatic groups can show the title again. |
| **Hide from this page** | Removes any pin and excludes the title from every group here. |
| **Unhide** | Open the hidden count below the groups and select **Unhide** beside a title. This clears the exclusion without restoring a former pin. |

![Unhide beside Barbie in the expanded hidden list](../images/connections-unhide.png)

Where available, **Something's wrong with this match** opens the related note and starts its catalog update. For a show this opens the series update.

Library stores ordered links in `library_connections_pinned` and exclusions in `library_connections_hidden` on the open note. A pin on one page does not create a reciprocal pin. Use **Undo** in the notice to reverse the last change. If editing controls are missing, wait for indexing to finish and check that pinned and hidden titles still belong to the selected folders. Switching folders can hide a pin without changing the link in your note.

## More like this

For a movie, show or game with `Status` set to `Completed` and a `Rating` of B, B+, A−, A or A+, Library can also request recommendations. Look at the end of **Details** for a movie or game and above **Credits** for a show.

![More like this shows Sense and Sensibility in the library and a plus on Wuthering Heights](../images/connections-recommendations.png)

Library can request recommendations automatically as the section approaches the visible part of the note. Movies and shows send `tmdb_id` to TMDB. Games send `IGDB ID` to IGDB for similar games. The service must be configured and the ID valid. Library can reuse results during the session while offline. If there are no suggestions, the row can disappear.

Up to 12 distinct recommendations appear in provider order. Library skips the current title, hidden suggestions and titles graded C, C−, D+, D, D− or F. Select an existing title to open its note in a new tab. A **+** opens Add with the suggested title for review.

Right-click or press and hold a suggestion for **Hide here**. **More like this options** (•••) also lists **Hide** followed by each title and **Show** followed by the hidden count to restore all. Use **Undo** in the notice to reverse the change. Library saves these exclusions in plugin settings by note path, separately from Connections links.

[Configure catalog services](../setup/services.md) · [Add a title](../import/add.md) · [Arrange note sections](../customize/templates.md)
