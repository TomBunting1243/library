# Media folders

Choose where Library looks for titles and saves new ones in the current vault. Run **Library: Set up collections** from Obsidian’s command palette. To go straight to the folder list, open **Settings → Library → Collections** and select **Choose folders…** beside **Media folders**.

## Set up your library

The first time you enable Library in a new vault, review the proposed locations. **Not now**, Escape or × before saving leaves every collection unassigned, even after restart. A folder named `Library/Movies` can already contain films without becoming your Movies collection. To return later, run **Library: Set up collections**.

When Library can create all four folders and you haven’t saved a folder choice, setup lists the four [standard paths](#create-a-standard-folder). All four start checked. Use **Deselect all** or **Select all** and adjust individual collections. Choose at least one.

- Check **Markdown only for new media notes** to save new titles without Library or Bases blocks. [Media pages](../reference/settings.md#media-pages) controls header visibility separately.
- Leave **Download posters for new titles** off to keep a catalog image link in each new note. Turn it on to save a supported poster or cover in the `Artwork` folder beside the note instead. Save your folder choices to apply the setting. You can change it later in [Settings → Library → Metadata services](../reference/settings.md#metadata-services).
- Select **Set up 4 collections** or the count shown to create the selected folders and save your choices. Library creates the parent `Library` folder if needed. If setup stops partway through, check which folders exist and review your saved choices before continuing.
- Choose **Use existing or custom folders…** to [pick folders individually](#choose-a-folder).

If a standard folder already exists or you have saved assignments, setup offers these choices.

![Returning setup with folder choices, Metadata services and Home and collection pages](../images/folders-setup.png)

| Choice | What opens |
| --- | --- |
| **Start a library** | **Media folders** with instructions for creating a folder. One collection is enough. |
| **Use existing notes** | The same folder list with instructions for previewing the notes in it. No import or conversion runs. |
| **Metadata services** | Go directly to [catalog connections](#metadata-services) without changing folders. |
| **Home and collection pages** | Go directly to [page selection](#home-and-collection-pages) to open existing pages or create missing ones. |
| **Close** (×) | Leave setup. Saved choices and files remain. |

If setup opened because **Add** couldn’t find a folder, choose or reconnect that collection, save and run **Add** again.

## Choose a folder

1. Select **Choose** beside **Movies**, **TV**, **Books** or **Games**. Use **Change** for a collection that already has a folder.
2. In **Search vault folders**, type part of the path. Every word must match somewhere in the path, in any order and with any capitalization. For example, `films media` finds `Media/Films`.
3. Click a folder or use the up and down arrows and press Enter. The path appears on the collection card. **Cancel** or Escape in the picker returns without choosing.
4. Check every card, including any marked **Existing folder**. Select **Clear** to leave a collection unassigned. This removes the path from the draft and keeps all files.
5. Optionally select **Preview collection**, then **Save folders**. Guided setup skips [Metadata services](#metadata-services) for Books alone. Saving from Settings closes the folder dialog.

### Create a standard folder

If the standard path exists, select it in the picker. Otherwise select **Create standard folder…**. Review the proposed paths and select **Create folder**. For a new movie collection, this creates `Library` and `Library/Movies` if both are missing. Choosing another collection uses the existing `Library` folder.

![Confirmation lists the two missing folders for Movies before either is created](../images/folders-standard.png)

**Back** returns to the picker without creating a folder. **Create folder** takes effect immediately, even if you cancel later. **Save folders** applies the assignment. If Library can’t confirm creation, check the file explorer and reopen the picker. Select an existing folder or confirm only the paths still missing.

| Collection | Standard folder | In a custom folder |
| --- | --- | --- |
| Movies | `Library/Movies` | Supported notes can log watches and update details. Use the playlist page to add titles. The header has no editing controls for status, grade or artwork. |
| TV | `Library/TV` | Episode and show actions depend on the note structure. The show header omits artwork and delete controls. |
| Books | `Library/Books` | Recognized notes support progress, reviews, grade and playlists. Artwork commands are limited. |
| Games | `Library/Video Games` | Supported notes offer **Start playing…** or **Log session…**. Use the playlist page to add titles. The header has no editing controls for status, grade or artwork. |

Use **Library: Page actions…** on a title to check which controls are available. To add a movie or game without the title’s **Playlist** button, open the playlist and select **Add titles…**.

### Create a custom folder

![Creating Movies at the vault root with the resulting folder path shown](../images/folders-create.png)

From the picker, select **Create custom folder…**. Set **Parent folder** to **Vault root** or a listed folder. Enter one **Folder name** and check **Folder path**. **Create folder** creates the directory immediately and selects it in the draft. **Cancel** on the form goes back to the picker.

**Discard choices** leaves newly created folders in the vault. On the main **Media folders** screen, **Cancel**, × or Escape asks **Discard unsaved folder choices?** when the draft has changed. Select **Keep editing** to return or **Discard choices** to leave the saved assignments alone.

### Folder limits

- Choose one directory per collection within this vault. Siblings such as `Media/Films` and `Media/Books` work. Two collections can’t share a directory or use one another’s subdirectories. Capitalization alone doesn’t distinguish paths.
- The vault root is a parent only. Library excludes the top-level `Library` directory itself, the vault configuration folder and protected paths such as the old Articles, Podcast and YouTube folders under `Library`. Existing defaults such as `Library/Movies` can still be selected.
- Each name must fit in 255 UTF-8 bytes. Avoid leading or trailing spaces or dots, control characters, reserved device names such as `CON`, and the characters `< > : " / \ | ? *`. If a folder already exists, select it in the picker. If a file occupies the path, choose a different name.
- Obsidian needs access to list the folders. Creating a directory requires write access to its parent. Saving assignments requires write access to the plugin’s settings. Previewing a title doesn’t establish that Obsidian can write to its note.

## Preview collection

![Media folders preview showing two movies in Films and an empty TV folder with zero shows and zero episode notes](../images/folders-preview.png)

With at least one path selected, **Preview collection** checks the draft against Obsidian’s local index of Markdown properties. It shows totals and up to three example titles with file paths per collection. It doesn’t read note bodies, contact catalog services, move files or save the draft.

| Collection and suggested path | What the preview counts |
| --- | --- |
| **Movies** · `Library/Movies` | Direct children with `Type: Movie`. With no type, a positive numeric `tmdb_id` or an `imdb_id` beginning with `tt` followed by digits can identify a movie. TV, season and preview notes are excluded. |
| **TV** · `Library/TV` | Shows and episode notes counted separately, including subfolders except the top-level `Playlists` branch. A show can use `Type: TV` or `Series: true` without a season. A conflicting type such as `Type: Project` rules it out. Season notes appear in the skipped count. |
| **Books** · `Library/Books` | Notes with `Type: Book`, including subfolders. The standard Books collection page is excluded. |
| **Games** · `Library/Video Games` | Direct children with a nonempty **Status** and `Type: Game` or `Type: Video Game`. In the standard folder, an older game without a type needs a positive numeric `IGDB ID` and a recognized game status. Conflicting types or TV properties can prevent a match. |

**At least** and **No … confirmed yet** mean the count is incomplete. Obsidian may still be indexing, or a note may have missing, conflicting or unreadable properties. Choose **Refresh preview** after indexing or editing. If the folder contents change, request a new count. **Unrecognized** means the indexed note didn’t match the collection’s rules. Compare its [properties](../reference/properties.md) with a recognized title.

**Preview unavailable** applies to the affected folder. Check the path and refresh. If the folder list itself fails to load, select **Reload folders**. If creation couldn’t be confirmed, check the picker for the new folder before creating it again.

## Metadata services

![Guided setup with TMDB and IGDB rows and How to get API keys](../images/setup-metadata.png)

Movies and TV share one TMDB key. If you select both collections, link it once. Games use IGDB. [Daily TV checks](services.md#movies-and-tv) are off by default. Books use Open Library without a key. If you selected only Books, setup skips this screen.

Select **How to get API keys** for the built-in guide. Select **Link…** to choose an existing Obsidian secret or **Add secret**. Links take effect immediately. Select **Continue** with or without keys. For the full list, open **Metadata services** directly from setup or [connect services later](services.md) in **Settings → Library → Metadata services**.

## Home and collection pages

![Home and four assigned collection pages selected for creation](../images/setup-pages.png)

For interactive notes, guided setup preselects available pages for Home and your assigned collections. **Skip pages** takes you to the result without creating pages. Markdown-only setup skips this step. You can open **Home and collection pages** directly from setup to see all five paths. Choose **Set up** for a collection without a folder.

1. Review the paths. **Open** displays a recognized page. If another note occupies the destination, Library leaves it untouched. Check the path before trying again. With custom folders, **Titles** and **Page** show separate locations. Creating a page leaves titles in place.
2. Adjust the checks or choose **Select all**. Select **Create 1 page** or the displayed count once. Library creates missing parent folders as needed.
3. Review the result. Use **Choose more pages** for pages you left unchecked. **Library: Recent changes** offers **Undo** for verified creations. It checks each page separately and keeps pages you’ve changed.

![Your library is ready with collection and page counts, Open actions and Add a title](../images/setup-ready.png)

If you see **Review your pages**, check the result beside each path. Use **Check again** to verify pages after resolving a problem.

On **Your library is ready**, select **Done**, **Open** beside a page or **Add a title**. With several collections, choose one from the list. **Back** or Escape returns to the results. With one collection, the button names it directly. **Add book** searches Open Library without a key.

## Change or reconnect a collection

On a new installation, **Existing folder** marks a suggested path you can keep, change or clear. On upgrade, Library keeps your saved assignments and any collections you left blank. If an older settings file has no folder choices, Library continues using the standard folders that already exist until you save a selection. It leaves the notes in place.

**Save folders** stores all selected paths together in the vault’s plugin settings, normally `.obsidian/plugins/jack-library/data.json`. After that, a blank card stays unassigned even if the standard folder exists. Leave at least one folder selected. An unchanged saved selection needs no further save.

| Situation | Action |
| --- | --- |
| The titles are in a different folder | Select **Change**, choose the new location and preview it. Save to switch the collection. To switch back, choose the old path again. |
| **Folder unavailable** | If a folder is still syncing, wait for it to appear in Obsidian. Select **Reconnect** and choose its current location, or **Clear** the card if you no longer use that collection. Resolve every unavailable or overlapping path before saving. |
| **Your folder choices changed. Review them before saving.** | Select **Review current folders** to replace the draft with the latest saved choices. Reapply the changes you still want and preview again. |
| **This version of Library can’t edit these folder choices.** | Folder editing is disabled. Open the vault with a version that supports the saved settings. |
| Library can’t confirm a save | Reopen **Choose folders…** and check which folders are selected before making any further changes. |

### What follows the new path?

Library’s title search, existing-note picker, Home, collection views and saved Library searches use the selected folders. New titles go to the selected collection. Reopen any pending add or update if the location changed during review. A recognized note still needs the properties and related files required by the individual action.

Changing a path leaves notes in their original locations. It also leaves Home at `Library/Library.md` and the collection pages at their own displayed paths. New Bases exports include the selected path in their filters. Check the filters in existing Bases separately or export them again.

### Playlist folders

New playlists go in `Playlists` inside the selected collection folder. For example, selecting `Shows` for TV puts new playlists in `Shows/Playlists`. This applies to playlists created on a collection page or from search. Check **Saves to** for both the destination and the folder supplying the titles.

| Selected folder | On the collection page | Result |
| --- | --- | --- |
| Books in `Reading` | **New** → **New playlist**, enter `Earthsea`, then **Create & add books** | Creates `Reading/Playlists/Earthsea.md`. Books in `Reading` and its subfolders can join. |
| Games in `Media/Games` | **New** → **New playlist**, enter `Weekend`, then **Create & add games** | Creates `Media/Games/Playlists/Weekend.md`. Games directly in `Media/Games` can join. |

The playlist is saved before the picker opens. Closing the picker leaves the list in place. Use **Add titles…** on the playlist to continue.

Changing the collection folder leaves the original playlist, its `Playlist Source Folder`, Base filters and title links in place. The playlist header can show a folder warning instead of counts and actions. Open **Choose folders…**, select **Change** beside the collection (**Reconnect** if unavailable), choose the original title folder named in the warning and select **Save folders**. Reopen the playlist to see its members and controls. This switches the whole collection back. To keep the new folder selected, [create a separate playlist](../library/playlists.md) there.

Older lists in `Library/Books/Playlists` or `Library/Video Games/Playlists` can stay there when Library can verify their original source. Select that source even if the playlist file itself is elsewhere.

### Logging in a custom folder

| Collection | Additional requirements |
| --- | --- |
| **Movies** | Watch logging requires an unambiguous `Type: Movie`. A provider ID alone may be enough for preview but insufficient for logging. |
| **TV** | Logging the next episode uses the show’s directory and up to two levels below it. For a show note directly under the TV root, keep the seasons and episodes in a sibling folder with the same name as the note, without `.md`. |
| **Books** | **Update progress…** requires a recognized book that supports progress updates. Completed books don’t offer this action. |
| **Games** | **Start playing…** applies to `Queue`, `Backlog`, `Wishlist` and `Index`. **Log session…** applies to `In Progress`. For other statuses the log picker can open the note without changing it. |

[Connect metadata services](services.md) · [Add titles](../import/add.md) · [Use Library with Bases](../bases/bases.md)
