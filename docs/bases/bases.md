# Bases

Use a Base to show the notes that match a filter. In Obsidian, enable **Bases** under **Settings → Core plugins** and **Library** under **Community plugins**. Open a `.base` file from the file explorer or put a `base` block in a Markdown note. Open the view menu at the upper left and choose **Add view** to add one of the [six Library layouts](views.md). Choose a view by name to switch to it.

Bases work with Markdown-only title notes. You can browse any matching results. To save a queue order or year ranking, [check that every result belongs to a selected collection](actions.md#when-order-controls-are-missing).

![Movie posters in a standalone Base with the view menu and result count](../images/bases-standalone.png)

## Embed the movie queue in a note

In Source mode, paste the entire block below on its own lines, including both lines of backticks. Switch to Reading view. **Movie queue** lists Markdown files directly in `Library/Movies` with `Type: movie` and `Status: Queue`.

````markdown
```base
filters:
  and:
    - file.ext == "md"
    - file.folder == "Library/Movies"
    - note.Type == "movie"
    - note.Status == "Queue"
views:
  - type: library-up-next
    name: Movie queue
```
````

Replace `Library/Movies` with your selected Movies folder. For example, use `file.folder == "Catalog/Films"` for a collection in `Catalog/Films`. Use the vault-relative path with forward slashes and no trailing slash. `file.folder` tests the immediate parent, so a playlist in a subfolder stays out. `and` requires every condition. The filter reads stored values, including spelling and case. For example, a watched movie can display **Watched** while its `Status` is `Completed`.

Choose **Library posters** for covers instead. In the block, replace `library-up-next` with `library-posters`. To keep both layouts, append these two lines under the existing `views` list, aligned with the first entry.

```yaml
  - type: library-posters
    name: Queue covers
```

![Watch list note with an embedded Movie queue and three numbered rows in Reading view](../images/bases-inline.png)

## Reuse a Base across notes

Save just the YAML from `filters:` through the last view setting in a plain text file named `Movie queue.base` in the vault. Omit the code fences. Open the file directly to edit its views, or use an embed in any note.

| Markdown | Result |
| --- | --- |
| `![[Movie queue.base]]` | Display the saved Base inside the note. |
| `![[Movie queue.base#Queue covers]]` | Display the view named **Queue covers** if you added the second view above. |
| `[[Movie queue.base]]` | Insert a link that opens the Base. |

A file embed shares its view definitions with every other embed of that file. A fenced block keeps its definition in its own Markdown note. Both read the same title notes. Changing a title’s status can remove it from every view filtered to its previous status.

For a book wishlist, use **Library posters** and filter on `note.Type == "book"` and `note.Status == "Wishlist"`. Set the folder condition to your Books folder, for example `file.folder == "Reading"`. This filter still finds existing entries when [Wishlist](../library/collections.md#jump-to-a-section) is off.

## Base toolbar

| Control | Use |
| --- | --- |
| View name and result count | Switch between named views of this Base. The count describes matching files. A timeline can show several events for one file. |
| **Sort** | Choose a property and direction. Some Library layouts apply their own order to the results. |
| **Group** | Divide results by property. For example, group posters by `Status`. |
| **Filter** | Set conditions for the Base or the current view. A view filter narrows the shared results. |
| **Properties** | Choose fields for layouts such as **Table**. Use the Library view options to change poster badges or timeline dates. |
| **Search** | Narrow the displayed results. Clear the search before reorganizing an entire queue. |
| **New** | Create a note through Obsidian. For a catalog lookup and a populated title note, use [Add titles](../import/add.md). |
| **Select** | Choose eligible titles in a poster or up next view for a batch action. |

## Missing results

Switch to **Table** with the same filters and inspect the folder, `Type` and `Status`. Remove one condition at a time to find the mismatch. A filename search only checks the filename. For example, replace the status condition with `- note.Director.toString().lower().contains("gerwig")` to match the director even when the filename contains only the film title and year.

If Obsidian cannot find the view, check that Library is enabled and that the `type` matches a [supported layout](views.md) exactly. For an older Base with an unavailable layout, add a **Table** view to inspect the same results without changing the title notes. The `name` is your label and can contain spaces.

[View names and options](views.md) · [Selection and ordering](actions.md) · [Saved searches](../search/saved.md)
