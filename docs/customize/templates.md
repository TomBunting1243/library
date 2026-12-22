# Note templates

Open **Settings → Library → Notes and logging → Note templates → Arrange…** to set the section order for a type of note. You can add Markdown to future notes and separately preview layout changes to files already in the vault.

![Movie template with Summary hidden and History moved above Review](../images/templates-arrange.png)

| To change | Use | What gets saved |
| --- | --- | --- |
| Future notes of one type | **Use for new notes** | Library saves the template in this vault’s plugin settings. Existing files stay intact. |
| Selected files | **Choose existing notes…** | Library applies the current arrangement to the Markdown files you approve. You can preview an unsaved arrangement. Applying it doesn’t save a new default. |
| Shortcuts in Reading view | [Jump to section](appearance.md#jump-to-section) | Only the menu changes. |

## Arrange

Select **Note type**. **Library default** uses the standard layout, which depends on the information available. **Custom** means Library has saved an arrangement for this type. **Unsaved changes** marks a draft.

On desktop, drag a row by its grip. On any device, use the **Move … up** and **Move … down** arrows. On title notes, **Quick note** stays first and **Summary** second. **TV season** calls the second row **Season overview**. Turn off either row’s **Show** switch to hide it in the rendered note. **Hidden** keeps the text in Markdown. Turn the switch back on to show it again. To change an existing file, apply the revised layout to that file.

For an existing title, put any opening callouts directly after the properties, before other text or headings. If both are present, leave a blank line between them.

```markdown
> [!quick-note] Quick note
> Check the commentary track.

> [!summary]
> Two friends return to their old neighborhood.
```

A plain `## Quick note` or `## Summary` heading stays in its existing place. Turning off **Show** for that heading causes a conflict. Keep it visible or convert its text to the corresponding opening callout before previewing again. On TV notes this also applies to `## Synopsis`, `## Overview` and `## Season overview`. When a TV note has no written overview, Library can place an interactive summary above the movable sections. See [Quick note in Markdown](../notes/controls.md#quick-note).

Each title type also has **Notes** and **Supporting material**. The other rows depend on **Note type**.

| Note type | Other sections in the arranger |
| --- | --- |
| **Movie** | Review, History, Details, Connections, Box office, Awards, Credits, Stills, Readwise |
| **Book** | Review, Reading log, Details, Highlights, Connections, Credits, Readwise |
| **Game** | Review, Playthroughs, Progress, Details, Screenshots, Commercial performance, Credits, Connections, Readwise |
| **TV show** | Series review, Seasons, History, Details, Air dates, Credits, Connections |
| **TV season** | Season review, Episodes, History, Details, Air dates, Credits, Connections |
| **TV episode** | Review, In this season, History, Details, Air dates, Credits, Connections |

**Moves an existing section** and **Existing section** identify content Library can move if the file already has it. Moving **Awards**, for example, doesn’t fetch awards. **Stills** and **Screenshots** can reserve a position for images you add later. **Playthroughs** stays in the Game template to preserve game history.

TV imports create shows and seasons. **Save arrangement** stores the episode layout for use with existing episode files. To update those files, use **Choose existing notes…**.

### Index pages

Choose **Movies index**, **TV index**, **Books index** or **Games index** under **Note type**. Move **Title and actions**, **Section counts** and **Waiting on you** to set their order on the page. Games also has **Backlog by length**.

| Index | Default shelf | Additional rows |
| --- | --- | --- |
| **Movies index** | None | Watched, Finished playlists |
| **TV index** | Watching shelf | Watching, Finished, Finished playlists |
| **Books index** | Reading shelf | Reading, Finished |
| **Games index** | Playing shelf | Playing, Finished, Finished playlists |

**Wishlist for books and games** is off by default under **Settings → Library → Collections**. Turn it on to include **Wishlist** between **Backlog** and **Index** in the default Books and Games layouts. A saved custom layout keeps its own sections and order. Turning the setting off leaves existing headings, saved layouts and title statuses intact.

To add the section to an existing index, open the corresponding layout in **Arrange** with Wishlist enabled. If your custom layout omits **Wishlist**, **Restore default** loads the current default into the draft. Check the whole arrangement, including any custom writing and section order. Use **Choose existing notes…** and [compare the changes](#select-and-compare-files) before applying. Saving the default for future pages is a separate step.

The default shelves show active titles only. Moving **Watching shelf**, for example, leaves the full **Watching** section in place. When no series is active, the shelf disappears. **Queue** remains a separate section on every index.

All four default arrangements include **Queue**, **Backlog**, **Index**, **Upcoming**, **Favorites**, **Playlists** and **Search**. Rows marked **Existing section** move a heading only if the note already has it. **Search** corresponds to `## Lenses`. On TV, **Playlists** and **Finished playlists** correspond to `## Collections` and `## Finished collections`.

New default layouts omit **Find** and queue previews. An older saved layout can include **Find** or show **Up next** from Queue. To use the current defaults for future indexes, choose **Restore default**, then **Restore for new notes**. Existing pages keep their shelf behavior and any authored `## Find` section. **Choose existing notes…** offers the matching [collection index](../library/collections.md#read-the-shelves) for reordering.

## Add writing

1. Choose **Movie**, move **History** above **Review** and click **Add writing** below the sections.
2. Set **Place after** to **History**. **At end** is the default. Index pages also offer **Beginning**.
3. Enter the following in **Writing** and click **Done**.

```markdown
## Friday night

- Who picked the film?
- What stayed with us?
```

![Add writing with the Friday night Markdown prompts placed after History](../images/templates-writing.png)

**Done** adds the writing to the draft. The first line identifies the new row. Move it with the arrows or select its title to open **Edit writing**. **Cancel** leaves the draft arrangement as it was. **Remove writing** asks for confirmation and removes the row from the template. It leaves text already copied into notes alone.

Use ordinary Markdown headings, lists and links. Give each section a heading distinct from Library’s own headings. Close any fenced block. The editor rejects empty writing, HTML tags, scripts, plugin commands and duplicate Library sections. The entire template can contain up to 256 sections and 64 KB of encoded text.

## Preview and save

For a custom layout or edited draft, **Preview** shows **Example layout** for the selected type. The untouched default or a pending reset has no generated example. **Interactive** marks controls. Check **Hidden in this example**, **When you add content** and **Only if the note already has this section** for rows outside the visible example. Expand **Example Markdown** to see what Library would write.

![Movie example layout with the Friday night prompts below History and Summary listed as hidden](../images/templates-preview.png)

Choose **Use for new notes**. After **Saved for new notes.**, the next Movie note includes the Friday night prompts after History. With **Markdown only for new media notes** on, new title notes omit interactive sections and empty sections have no reserved position. For writing that starts with prose, Markdown-only creation adds a heading such as `## Writing` to separate it from the preceding section. This preference leaves indexes alone.

A graded Markdown-only title can also show a plain **Grade** section. To keep the grade only in properties, turn off [**Write letter grade in Markdown**](../reference/settings.md#notes-and-logging). You do not need to change or reapply the template.

If the template has no place for a section supplied by the catalog, Library stops creation and names the missing section. Restore the default for that type to include it again.

**Restore default** stages the standard layout. **Default selected** means you still need to save the reset. Choose **Restore for new notes** or, for episodes, **Save arrangement**. If prompted, **Keep editing** returns to the draft. **Discard changes** abandons it. If the saved template changed elsewhere or Library couldn’t verify a save, copy any writing you need and reopen settings to check the current template.

## Choose existing notes…

Library uses the section order shown in **Arrange**. It can move sections you positioned by hand in the file. It keeps the file’s properties and writing. It won’t insert the Friday night prompts into older files. Applying a layout can add Library blocks even with Markdown-only creation enabled.

### What moves with a section?

Outside a marked template row, Library moves a recognized level-two section with its contents, including subheadings such as `### Cast`. A separate custom level-two section stays in the gap between the sections being rearranged. This example shows the relative order of three Movie headings after moving **Notes** ahead of **Details**.

| Before | After |
| --- | --- |
| `## Details` and its table | `## Notes` and its nested headings |
| `## My section` and its links | `## My section` and its links |
| `## Notes` and its nested headings | `## Details` and its table |

Library also keeps sections omitted from the arrangement. In Source mode, paired `folio-slot` comments can mark the boundaries of a template row. Keep both markers with their contents. If you answered a prompt under `## Friday night`, moving that writing row in **Arrange** moves your answer with it. Editing the prompt leaves your answer intact. Removing the row leaves the existing answer in its gap. Adding a new row with the same heading gives it a separate identity.

### Select and compare files

1. Choose the note type, then **Choose existing notes…**. The list includes recognized files in the selected media folder or the matching index. If indexing is still underway, use **Refresh** when it finishes.
2. Type in **Search by file name or path**. Check individual files or use **Select all … matches** after entering a search. Selections persist across searches. Click the **… selected** count to review the selection, including files outside the current search. **Clear selection** removes all selections. **Previous** and **Next** move between pages of up to 50 items.
3. Choose **Preview changes**. **Cancel** stops the preview without editing files. **Back** returns to the previous screen.

![Template preview with Little Women ready, its Before properties visible, and one conflict to skip](../images/templates-compare.png)

| Preview group | Action |
| --- | --- |
| **Ready** | Expand **Compare before and after** and check **Before** and **After**, including sections listed as unchanged. |
| **Unchanged · Library will skip these notes** | **Already matches** means there is nothing to write. |
| **Conflicts · Library will skip these notes** | Read the reason beside each path. For example, save open edits or close a second pane showing the same file. Go back and preview again, or check **Skip … conflicts** to enable applying just the ready files. |

Duplicate sections, damaged markers, misplaced opening callouts and moves across a level-one heading can cause conflicts. Check the file in Source mode. Give a personal section its own name if it duplicates a Library heading. Save changes in the selected file and in any open notes that link to it. Close duplicate panes for the selected file.

Save a copy of any **Before** and **After** text you’ll need later. The comparison closes when you apply the template. Results show each path and its outcome.

If nothing is ready, **Preview again** checks the selection afresh. Otherwise, **Apply to … notes** writes the ready files one at a time. A preview works once. Changes to the file, its incoming links, the linking notes or their open panes can cause a skip. **Stop after this note** leaves earlier updates in place.

![Little Women updated, two notes skipped, and Undo 1 change available](../images/templates-result.png)

Library reads each file back and checks it against **After** before reporting **Updated**. Review **Skipped** paths individually. **Uncertain** means a write may have reached disk but Library couldn’t verify it. The batch stops. Record the path and reason. Compare the file in Source mode with your saved copy or a backup before [recovering a partial save](../help/undo.md#a-save-only-partly-succeeded).

**Undo … changes** attempts to restore verified updates once, in reverse order. Even a same-length edit can prevent restoration. Check **Undone** and **Not restored** for each path. Use **Done** after deciding whether to undo.

[Media folders](../setup/folders.md) · [Appearance and Markdown settings](appearance.md) · [Undo and recovery](../help/undo.md)
