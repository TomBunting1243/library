# Posters, banners and screenshots

To change a title’s header image or add pictures to the note, open the title in Obsidian and run **Library: Page actions…** from the command palette. The available commands depend on the title, its folder and its catalog ID.

## Download the current poster

By default, new catalog notes link to online artwork without saving a vault attachment. For a title with a supported online JPEG poster or cover, run **Library: Page actions…** and choose **Download current poster**. Where the artwork chooser is available, **Change poster…** also offers this action. Library saves a copy in the `Artwork` folder beside the note and updates its display poster property. Library does not download Google Books artwork. If a provider is unavailable or returns an unsupported image, the note keeps its online poster. **Undo** restores the original note and removes the new image only when Library can prove no other vault file could be using it. Otherwise the file stays in Artwork.

![Change poster with the current movie poster, a selected replacement and the Save in folder](../images/artwork-poster.png)

## Download posters for new titles

By default, a new catalog note links to its online poster or cover. A cached thumbnail on one device is not an image file in the vault. To keep a local copy when adding titles, turn on **Download posters for new titles** during setup or in **Settings → Library → Metadata services**. For a newly added movie, TV show, book or game, Library can save a supported TMDB, Open Library or IGDB image in the `Artwork` folder beside the title note. Google Books images aren't downloaded. A failed image lookup or download leaves the online link in place. Manual entries, existing titles, TV seasons and episodes are unchanged. Turning this setting off stops future automatic downloads without deleting files.

Undoing Add can remove the new note and its poster together. If the note or JPEG changed, Library stops rather than overwriting it. If another vault file might use the poster, Library leaves the image in `Artwork` and shows its path. Undoing only a playlist membership leaves the title and poster in place.

If you add a new game from a playlist before confirming its collection folder, Library keeps the online link. Confirm the Games folder during collection setup to use automatic downloads for future additions.

## Change poster and Change banner

Open **More** on the title or right-click or long-press the image. If a movie or show has no banner, the poster menu also offers **Change banner…**.

| Title | Available images | Source |
| --- | --- | --- |
| Movie | **Change poster…**, **Change banner…** | TMDB posters and backdrops for the movie’s `tmdb_id` |
| TV show | **Change poster…**, **Change banner…** | TMDB posters and backdrops for the show’s `tmdb_id` |
| TV season | **Change poster…** | The show’s TMDB ID and the season number. A season without a poster can display the show’s poster. |
| Game | **Change poster…** | IGDB cover and artwork for the game’s `IGDB ID` |

These header actions are available in the standard folders `Library/Movies`, `Library/TV` and `Library/Video Games`. Custom folders omit the image pickers from title menus. To supply a missing catalog ID for a movie or game, use [Update info](updates.md).

For a missing book cover, run **Library: Checkup**, open **Missing poster** and choose **Find poster…**. Library first looks for covers on the work or edition in `Open Library Key`. Without a usable key or cover, it searches Open Library by title and available author, using up to 12 results. Compare the cover with your copy before saving.

Checkup also offers **Find poster…** for movies and shows, and **Find banner…** for movies under **Missing banner**.

![Change banner with a selected TMDB backdrop and the Save in folder](../images/artwork-banner.png)

| Control | Effect |
| --- | --- |
| **Current** | Shows the saved image for comparison when available. For a local image, link to the file in the vault. For remote images, Library recognizes supported TMDB, IGDB, Open Library and Apple artwork URLs. Other remote links have no preview. |
| **Save in** | Shows the `Artwork` subfolder beside the title note. Check the folder before saving. |
| **English** and **Other** | Separate TMDB choices when both groups exist. English comes first, then images within each group sort by rating and width. |
| Image tile | Select one replacement. Select it again to clear it or choose another to switch. |
| **Show all N** | Expands the initial selection of up to 24 images. The number counts available choices. |
| **Use this poster** or **Use this banner** | Downloads the selected image and saves the new path in the note. Requires a selection. |
| **Cancel** | Closes without changing the image. |
| **Try again** | Repeats a failed lookup when available. An empty grid can also mean the catalog has no other image. |

Library uses the first available numbered name, such as `Library/Movies/Artwork/Little Women (2019) - poster 1.jpg`. A poster sets `display_cover` and a banner sets `display_banner`. These take priority over older `Cover` and `Banner` properties. Library keeps the older properties and files. **Undo** restores the previous note and removes the newly saved attachment when both are unchanged.

## Browse stills

On a movie, choose **Stills** in the header. If the menu offers a choice, select **Browse stills…** to add pictures to the note or **Change banner…** to replace the header image. **Library: Page actions…** also lists **Browse stills…** directly.

![Browse stills with two numbered TMDB backdrops selected and Add stills enabled](../images/artwork-stills.png)

Library requests backdrops for the movie from TMDB. Select images in the order they should appear. Each badge shows its position. Select an image again to remove it and renumber the rest. **Add stills** requires at least one selection. **Cancel** discards the selection.

Library appends Markdown images under `## Stills`. It skips duplicate choices and URLs already present in the body at the same size. If no new backdrops remain, the picker stays closed. These images load from TMDB when viewed. For example, an image with the path `/frame.jpg` produces the following embed.

```md
![](https://image.tmdb.org/t/p/w1280/frame.jpg)
```

## Choose screenshots

On a game with a numeric `IGDB ID`, choose **More** → **Choose screenshots…**. The **Screenshots** shortcut in the header jumps to an existing section.

![IGDB screenshot grid with the Save in folder and Use screenshots disabled](../images/artwork-screenshots.png)

Select one or more IGDB images in order. Select a numbered tile again to remove it. **Use screenshots** changes to **Use 1 screenshot**, **Use 2 screenshots** and so on. **Cancel** closes the picker. If IGDB returns no screenshots, there are no tiles to select.

Check **Save in** for the `Screenshots` subfolder beside the game note. Library downloads the selected JPEGs there and appends vault embeds under `## Screenshots`. It uses the next free number for each file. A first selection for a note named `A Short Hike.md` can produce this embed.

```md
![[Library/Video Games/Screenshots/A Short Hike - Still 1.jpg]]
```

Both pickers create the section if missing, using its template slot when available. If Library asks you to check the section, look for duplicate headings, a heading at the wrong level or a misplaced template marker. Use **Undo** after adding images to restore the previous note. For game screenshots this also removes the new files if they still match the saved copies. If Library reports that a note or attachment changed during saving, check both before retrying.

[Configure catalog services](../setup/services.md) · [Find missing artwork in Checkup](../help/checkup.md) · [Undo a change](../help/undo.md)
