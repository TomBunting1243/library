# Library troubleshooting

Open **Settings → Library** in Obsidian to check the running version, collection folders and service settings. If a save failed and the draft is still visible, [copy the draft](undo.md#keep-an-unsaved-draft) before reloading anything. A reload clears session Undo.

## Library won’t start or an update hasn’t appeared

| Symptom | What to do |
| --- | --- |
| Library is missing from Settings | Check **Settings → Community plugins** in this vault. Library needs Obsidian 1.11.4 or later. For a manual installation, check that `manifest.json`, `main.js` and `styles.css` are together directly under `.obsidian/plugins/jack-library/` with the default configuration folder. Preserve `data.json` when replacing release files. |
| **Version** says a different version **is installed** | The version at the start of **About → Version** is running. Finish any recovery, then quit and reopen Obsidian to load the installed files. Check **Version** again. |
| **Library settings couldn’t load** | Close and reopen Settings. If the message says **This version of Obsidian can’t load Library settings**, update Obsidian and try again. |
| **Library couldn’t confirm the change** | Reload Library and check the saved setting before repeating it. For a key, reopen Settings and check its status on that device. |
| A command is missing | Let Library finish indexing. For a note command, open the relevant media note and check the command palette again. Section commands are off by default. Enable [Collection section commands](../reference/settings.md#collection-section-commands) in **Settings → Library → Collections**. Some require an existing heading. **Library: Checkup** and **Library: View title history** require a ready index. |
| **Library: could not open this interface. Try again.** | Invoke the command again. For **Couldn’t open Library setup**, use **Library: Set up collections**. |

## A collection is empty or Search misses titles

![Media folders showing the selected paths, recognized titles and Refresh preview](../images/troubleshooting-folders.png)

If Add asks you to choose or reconnect a collection, open **Settings → Library → Collections** and select **Choose folders…** beside **Media folders**. Use the same controls if titles disappeared after an upgrade.

1. Compare each path with the folder containing the actual notes. Use **Choose** for an unassigned collection, **Reconnect** for a missing folder or **Change** to pick another. Collections need separate folders. **Clear** removes the selection when you save and leaves the notes in place.
2. Choose **Preview collection**. Check the recognized counts and sample paths. Use **Refresh preview** if Obsidian has since indexed more notes. Previewing leaves the files in place.
3. If **Your folder choices changed. Review them before saving.** appears, choose **Review current folders**. This replaces your draft choices with the current selection. Reapply any intended changes.
4. Choose **Save folders**. If Add opened setup, run Add again after saving.

| Search symptom | What to do |
| --- | --- |
| **Indexing your library…** | Wait for indexing to finish. A count followed by **results so far** can grow. |
| **No matching titles.** in Search or **No library match** in the editor | Run **Library: Search** with just part of the title. Remove field restrictions such as `kind:movie`. If you haven’t added the title yet, use the appropriate Add command for a catalog lookup. |
| Only 20 results appear | Select **Show all 𝑛 results**. At **Show the first 500 results**, narrow the query to find titles outside the first 500. |
| A Base says **No matches. Try clearing a filter.** | Remove a filter in the Base. In a guide with **No matches. Check Filter in the toolbar.**, check **Filter** in the toolbar. |

## Wishlist is missing

Open **Settings → Library → Collections** and turn on **Wishlist for books and games**. It starts off. A selection containing a movie or TV title has no Wishlist option. For a game in progress, open the game to review the current playthrough before changing its status.

Turning the setting off leaves existing entries in place. You can still find them with `status:Wishlist` in [Search](../search/search.md) and move them to another status. If a sheet says **Wishlist is off**, choose another status or enable Wishlist before saving.

## Checkup skipped a title or can’t repair it

| What you see | What to check |
| --- | --- |
| **No titles to check** | Use **Preview collection** to verify that Library recognizes the notes. Check the folder, note type and indexing status. A note can have a folder of the same name. |
| **Couldn’t check** and a path | Reconnect the named folder. Other folders can still return results. A collection you left unassigned needs no repair. |
| **Open the note to fix this issue manually.** | Choose **Open note** and correct the property in Obsidian. See [when a finding needs manual repair](checkup.md#when-checkup-offers-open-note). |
| The finding disappeared | Choose **Review** below the counts if you dismissed it. Use **Bring back** to let Checkup report it again. |
| Duplicate cleanup stops | Check the named linking notes and compare both copies. Follow the [duplicate safeguards](checkup.md#duplicates). If changes have already started, [check the files and Trash](undo.md#recover-a-duplicate-cleanup) before trying again. |

## Catalog search or metadata fails

Use **Settings → Library → Metadata services** on the affected device. **Where keys are kept** describes the current storage. **Using a saved key on this device** means Library found an existing key. **in memory only** means the key is temporary. **Unlink** stops Library using a key on that device and leaves the key in Obsidian.

| Symptom | What to check |
| --- | --- |
| Movie or TV lookup fails | Check **TMDB API key** for **Library: Add movie** and **Library: Add TV**. |
| New TV episodes don’t appear | **Check for new TV episodes** starts off. Linking a TMDB key leaves it off. Turn it on to send eligible show IDs to TMDB for daily checks. An unfinished check retries hourly while Library is running. |
| One show is missing from episode checks | Check the selected TV folder and `tmdb_id`. Eligible statuses are `Watching`, `Queue`, `Backlog` and `Completed`. Check that `Airing Status` is empty, `Returning Series`, `In Production` or `Planned`. Shows known to have ended or been canceled can be skipped. |
| Rotten Tomatoes is missing after a movie update | Add and Update info use TMDB. Library can show a saved `Rotten Tomatoes` percentage, such as `72`. TMDB doesn’t supply that score. |
| **Couldn’t search IGDB.** | Check both **IGDB client ID** and **IGDB client secret** for **Library: Add game**. |
| **Couldn’t search Open Library.** or **Couldn’t reach Open Library.** | Book search needs no key. Check the connection, then choose **Try again**. To save a title now, choose **Manual** on a phone or **Add without lookup** in a wide window. You can [match the note later](../import/updates.md#book-editions). |
| The book has no page count or publisher | For a saved work, choose **Update info…** → [Find edition by ISBN…](../import/updates.md#find-an-edition-by-isbn). For **Page count unavailable**, enter `Pages` in Properties or log pages without a percentage. |
| **Find edition by ISBN…** is missing | The button appears for a saved Open Library work with no edition or ISBN. Library checks a saved edition or ISBN directly. If prompted to find the book, enter its ISBN in that search. |
| **This edition doesn’t match the saved work** | Check the ISBN against your copy and inspect **Open Library · Work**. Try the correct ISBN or close the preview without saving. |
| **The ISBN and Open Library record don’t match** or **Open Library couldn’t verify this edition** | Check the digits, including any leading zero, and compare [the saved IDs and source links](../reference/properties.md#books) with the edition. A work and an edition must be related. Reopen the update after correcting a mismatch. |
| An old Google Books link won’t import | A saved ID can identify an existing note locally. For a new match, search by title or ISBN, or paste an Open Library work or edition link. |
| **Obsidian can’t open its key controls.** | Update Obsidian before entering keys. For **Couldn’t check the key**, reopen Settings and try again. |
| A lookup fails repeatedly | Check the service settings on this device and restore network access. If the service limits requests, wait before trying again. |
| A lookup shows older details | **Metadata cache** keeps TMDB, IGDB and book results on this device for 24 hours by default. The range is 1–72 hours. Check again after the cache expires. Changing the duration doesn’t rewrite existing notes. |

## Blocks, headers or charts are missing

![Media pages with Plain view for media notes off, and Automatic headers and widgets, Always show titles in headers and Interactive Library blocks on](../images/troubleshooting-display.png)

- If headers and widgets disappear in Reading view and Live Preview, open **Settings → Library → Media pages**. Turn off **Plain view for media notes**. This changes the display and leaves the files untouched.
- If a `library` code block appears as text in Reading view, turn on **Interactive Library blocks** under **Media pages**. If the new note contains no blocks at all, check **Notes and logging → Markdown only for new media notes**. Changing this option leaves existing notes and indexes alone.
- **This older Library block is unavailable.** Open the note in Source mode to read the saved text. Changing the display settings won’t restore a retired block.
- If **Playlist** is missing on a movie or game in a custom folder, open the playlist itself and choose **Add titles…**. See [Media folders](../setup/folders.md) for the controls available in each location.
- For missing status and grade controls, check **Automatic headers and widgets**. If only the title is missing, check **Always show titles in headers**. When it’s off, Library can use Obsidian’s inline title.
- If a chart requests a date property, choose one in view options. Remove any result limit to include every month. For **No data to chart**, widen the filters. For **Couldn’t display the chart**, reopen the note.

## A note or template won’t save

If a notice says the note’s **properties have a formatting error**, open the named note in Source mode. Check the YAML between the opening and closing `---` lines. A reported line number counts from the beginning of the file. Correct the formatting and reopen the action.

For layout errors, open **Settings → Library → Notes and logging** and select **Arrange…** beside **Note templates**. When a new note needs a section missing from its layout, restore the default for that note type. Copy any custom writing first.

To change existing notes, select **Choose existing notes…**, select the files and choose **Preview changes**. Review the paths. If conflicts remain, select **Skip** with the conflict count to leave those notes alone, or go back to change the selection. Choose **Apply to** with the note count to update the reviewed files.

| Message or symptom | What to do |
| --- | --- |
| **Put Quick note first and Summary second.** | The [arranger](../customize/templates.md) pins both rows. For a TV season, the second row is **Season overview**. If a saved layout has lost those rows, copy any custom writing, choose **Restore default** and check the preview before saving. |
| **Keep Playthroughs to preserve game history.** | Copy any custom writing and restore the default Game layout. Keep **Playthroughs** in the arrangement. |
| **Close the unfinished Markdown block.** | Complete the open block in your writing. Give custom headings names distinct from Library’s section names. |
| **Library couldn’t read this layout.** | Check for duplicate sections and unclosed Markdown blocks. Keep the layout within 64 KB and 256 sections. Copy any writing you need before **Restore default**. For a new-note template, **Restore for new notes** saves the reset. |
| An existing file was skipped | Read the reason beside its path. Existing sections omitted from the template stay in the file. If Quick note or Summary uses a heading, keep it visible or use a callout. **Use for new notes** alone leaves existing files unchanged. |

![10 Things I Hate About You already matches, Spider-Man 3 has a heading conflict, and Undo 1 change is available for Little Women](../images/troubleshooting-template.png)

## A shortcut, link or widget stopped working

- **Library is still loading · open the link again in a moment** means the action needs another attempt after startup. For **interface unavailable**, open the equivalent command in Obsidian to check whether the interface loads.
- **it isn’t a Library link** can indicate a different vault name, an unsupported parameter or a malformed target. Test `obsidian://jack-library?do=now` to open Now. For a note, use a URL-encoded, vault-relative `file` ending in `.md`. For Add, use the supported title URL, including the series page for TV.
- **the note is gone** can also mean the target no longer qualifies as a media note. Check its current file path, type and collection. **this note has no grade to set** or **this note has no status to set** means the corresponding menu isn’t available there.
- For **reopen this widget**, reopen the widget after Library loads. A shortcut that opens a grade, status or Add sheet still requires your selection before it changes a note.

See [installation and upgrades](../setup/install.md), [metadata services](../setup/services.md) and [supported links and parameters](../reference/links.md).
