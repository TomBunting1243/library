# Library 1.0 manual

Library saves movies, TV shows, books and games as Markdown notes in Obsidian. You choose the folders, search a catalog and confirm which title to save. You can then update its metadata, log activity and organize the notes into collections and playlists.

[Search](search/search.md) · [Search syntax](search/syntax.md) · [Commands](reference/commands.md) · [Settings](reference/settings.md) · [Install or update](setup/install.md) · [All topics](#reference)

## 1. Install Library

Library requires **Obsidian 1.11.4** or later. Check your version under **Settings → About**.

**With BRAT**

1. Install and enable [BRAT](https://github.com/TfTHacker/obsidian42-brat) from **Settings → Community plugins → Browse**.
2. In **Settings → BRAT**, select **+** beside **Beta plugin list** (**Add beta plugin**).
3. Enter `TomBunting1243/library` in **Repository**, then press Tab or tap outside the field. No GitHub token is needed.
4. Choose **Latest version** to follow updates or **1.0.0 (Prerelease)** to stay on this beta. Select **Add plugin**.
5. If **Enable after installing the plugin** is off, enable **Library** in **Settings → Community plugins**.

**Manual installation**

1. Open [Public Beta 1 (1.0.0)](https://github.com/TomBunting1243/library/releases/tag/1.0.0). Under **Assets**, download `main.js`, `manifest.json` and `styles.css`.
2. Create `.obsidian/plugins/jack-library/` inside your vault. Put the three files directly in that folder and restart Obsidian.
3. In **Settings → Community plugins**, select **Turn on community plugins** if prompted, then enable **Library**.

If Library is already installed, check **Settings → Library → About → Version**. Public Beta 1 is `1.0.0 · build 78ceb678`. If 1.0.0 shows another build, [reinstall Public Beta 1](setup/install.md#reinstall-public-beta-1). For later releases, follow the [update instructions](setup/install.md#update-an-existing-installation).

## 2. Choose a media folder

On a fresh installation, **Set up your library** opens when you enable Library. To reopen it, open the command palette with Command-P on macOS or Ctrl-P on Windows and Linux. On mobile, use **Command palette** in the ribbon menu. Run **Library: Set up collections**.

![Set up your library with standard collection folders and an option for Markdown only](images/setup-start.png)

1. If setup shows the standard folders, **Movies**, **TV**, **Books** and **Games** start checked. Keep **Movies** selected for this tutorial. To set up just one collection, choose **Deselect all** and check that collection.
2. For plain Markdown and properties, check **Markdown only for new media notes**. Automatic headers stay visible. Leave it unchecked for interactive notes.
3. Choose **Set up 4 collections** or the count shown. Library creates the selected folders. For existing titles or different paths, use **Use existing or custom folders…** instead. If setup already shows **Use existing notes**, choose it. [Choose and preview your folders](setup/folders.md#choose-a-folder), then select **Save folders**.
4. **Metadata services** shows the credentials for your collections. Select **How to get API keys** or follow [Connect a catalog](#4-connect-a-catalog) below. Select **Continue** with or without keys. Books alone skip this step.
5. For interactive notes, review the selected [Home and collection pages](setup/folders.md#home-and-collection-pages). Adjust the selection and choose **Create 5 pages** or the count shown, or choose **Skip pages**. On **Your library is ready**, choose **Done**, **Open** beside an existing page or **Add a title**. With Movies alone, choose **Add movie**.

To add folders later, open **Settings → Library → Collections → Media folders**. Changing folders leaves existing titles in place. See [Media folders](setup/folders.md) for the controls available in each location.

## 3. Choose what goes into a note

Interactive notes are the default unless you selected Markdown only during setup. You can stop after import, add custom Base views or use interactive sections inside your notes.

| Level | Set up | Where you can stop |
| --- | --- | --- |
| **Import and update** | In **Settings → Library → Notes and logging**, turn on **Markdown only for new media notes** for properties and ordinary Markdown. Under **Media pages**, turn on **Plain view for media notes** to hide the automatic header and widgets. | Search a catalog, edit a title in Obsidian and use commands to refresh or log it. No Library or Bases blocks in new title notes. |
| **Custom Base views** | Enable **Bases** in **Settings → Core plugins**. Choose a Library layout in a Base or paste a filtered `base` block into a separate note. | Browse posters, reorder a queue or chart the notes. Title files can stay Markdown only. |
| **Interactive notes** | Leave **Markdown only for new media notes** and **Plain view for media notes** off. Use the default layout or open **Note templates → Arrange…** to choose the sections for each note type. | Put activity, reviews, progress and related titles inside notes. Home and collection pages are optional. |

![Markdown only for new media notes switched on, alongside Note templates and Default finish date](images/setup-plain.png)

**Markdown only for new media notes** changes what Library writes to new files. **Plain view for media notes** changes how existing and new titles appear. To keep a clickable header on plain files, enable the first switch and leave the second off. To rearrange sections in older notes, [select the files and preview the changes](customize/templates.md#choose-existing-notes).

## 4. Connect a catalog

For Movies or TV, sign in to [TMDB’s API settings](https://www.themoviedb.org/settings/api) and request an **API Key** for version 3. Use the shorter API key in Library. The **API Read Access Token** is a different credential.

1. Use **Metadata services** in setup or open **Settings → Library → Metadata services**.
2. Beside **TMDB API key**, choose **Link…**. Select an existing secret or choose **Add secret**. For a new secret, in **ID**, enter `library-tmdb`. Paste the key into **Secret** and select **Save**.
3. Check the status below **TMDB API key**. A stored key is available to Library on this device. The search in the next section checks whether TMDB accepts it.

![Metadata services showing TMDB and IGDB credentials and key-free Open Library lookup](images/setup-keys.png)

For a different first collection, use the corresponding command and catalog.

| Collection | Connection | First command |
| --- | --- | --- |
| TV | Same TMDB key as Movies | **Library: Add TV** |
| Books | Open Library needs no key. Link an optional [Google Books key](setup/services.md#books) to search Google Books first. An ISBN looks up a specific edition. | **Library: Add book** |
| Games | Link the **IGDB client ID** and **IGDB client secret** from the same Twitch application. | **Library: Add game** |

To check for new TV episodes automatically, link TMDB and turn on **Settings → Library → Metadata services → Check for new TV episodes**. This switch starts off. See [Metadata services](setup/services.md) for each catalog’s setup instructions. [Network requests and storage](setup/privacy.md) explains when catalog searches, covers and TV updates contact a service.

## 5. Find and save a title

1. Run **Library: Add movie**. Keep **TMDB** selected and enter `Little Women`.
2. Select the **2019** film. Check the director, **Greta Gerwig**, and the release year in the preview. On a phone, open **Details…** to see the credits, synopsis and Quick note field.
3. Leave **Queue** selected. Add a **Quick note** if you want a short comment at the top of the note. Select **Add to queue**.

![TMDB results for Little Women with the 2019 film selected, the preview on the right and Add to queue at the bottom](images/setup-movie.png)

The result now shows **Queue**. The confirmation offers **Undo**. An existing match can show **Move to …** or **Update** instead of an Add button. Check the existing file before proceeding.

## 6. Open the saved note

Close Add. Run **Library: Search**, enter `Little Women` and select the **2019** movie. This search uses the notes in your vault. It works without the Home page.

![The saved Little Women movie note showing its poster, director, Queue status, Log watch, Summary and Details](images/setup-title.png)

Switch the note to **Source mode**. The properties for this example include the following values.

```yaml
Type: movie
Title: Little Women
Year: 2019
Status: Queue
tmdb_id: 331482
```

The note also contains the catalog summary and the available credits and artwork references. Your own comments stay in **Quick note**. In **Reading view**, the visible controls depend on the two settings in step 3.

If you only want ordinary Markdown files, setup is complete. You can edit the note in Obsidian and use Library commands whenever you need them.

## 7. Optional updates and activity

- **Check the catalog match.** From the movie note, run **Library: Page actions… → Update info… → Check current match**. Compare the current and proposed values. Select **Update** to apply changes or **Cancel** to leave the file alone. If only the check date changes, choose **Mark checked** to record today. If there are no changes, close the window.
- **Record a viewing.** Use **Log watch…** in the header or **Library: Log viewing…** in the command palette. Check the date, add a grade or comment and save. The note moves from **Queue** to **Watched**. The stored status is `Completed`.
- **Check the result.** Reopen the title from **Library: Search**. Use [Recent changes](help/undo.md) to undo an eligible edit in the same session.

Run **Library: Open Movies** for the collection or **Library: Open Library home** for the overview. If you created the page during setup, it opens immediately. If the page is missing, review the proposed path and select **Create note**. To use a Base instead, copy the [movie queue example](bases/bases.md#embed-the-movie-queue-in-a-note) and set its folder filter to the folder you chose in step 2.

## Choose how to browse your library

| I want to… | Use | What happens when I add a movie? |
| --- | --- | --- |
| See other titles related to the open movie | [Connections](search/connections.md) | A matching title can appear in a group such as **Director**. You can pin or hide a result on this note. |
| Run the same query again | [Saved search](search/saved.md) | Reopen `director:"Greta Gerwig"` to find all current matches. |
| Keep a filtered view in a note | [Base](bases/bases.md) | The view follows the notes that meet its filters. Group by **Director** to browse several directors together. |
| Keep a specific set of movies in my own order | [Playlist](library/playlists.md) | Membership changes when you edit the playlist. Creating one from Search copies the results once. |

## Reference

| Area | Pages |
| --- | --- |
| Setup | [Installation, updates and recovery](setup/install.md) · [Media folders](setup/folders.md) · [Metadata services](setup/services.md) · [Network requests and storage](setup/privacy.md) |
| Import | [Add media](import/add.md) · [Add from a list](import/lists.md) · [Update info](import/updates.md) · [Artwork and screenshots](import/artwork.md) |
| Search | [Search controls](search/search.md) · [Syntax and field names](search/syntax.md) · [Saved searches, playlists and export](search/saved.md) · [Connections and recommendations](search/connections.md) |
| Library pages | [Home and Now](library/home.md) · [Movies, TV, Books and Games](library/collections.md) · [Playlists](library/playlists.md) · [Catch up](library/catch-up.md) |
| Activity and writing | [Timeline and title history](library/history.md) · [Reviews, Margins and highlights](library/writing.md) · [Reference pages](library/references.md) |
| Bases | [Create a Base](bases/bases.md) · [Six layouts and their options](bases/views.md) · [Selection, reordering and editing](bases/actions.md) |
| Interactive notes | [Page actions and Quick note](notes/controls.md) · [Movies](notes/movies.md) · [TV shows, seasons and episodes](notes/tv.md) · [Books](notes/books.md) · [Games](notes/games.md) |
| Customization | [Arrange templates](customize/templates.md) · [Appearance, motion and shortcuts](customize/appearance.md) |
| Lookup | [Commands](reference/commands.md) · [Settings and defaults](reference/settings.md) · [Properties and Markdown blocks](reference/properties.md) · [Links and menus](reference/links.md) |
| Help | [Checkup](help/checkup.md) · [Undo and unsaved changes](help/undo.md) · [Troubleshooting](help/troubleshooting.md) · [Example vault](examples/README.md) |
