# Example vault

[Download Friday Night](Friday-Night.zip) to inspect Library’s note formats, Search and a poster Base in a separate vault. The ZIP contains seven Markdown files and one `.base` file. It includes no plugin, settings or service credentials.

## Open the example

1. Extract the ZIP. In Obsidian, select **Open folder as vault** and choose the **Friday Night** folder containing `Friday Night.base` and `Library`.
2. [Install Library](../setup/install.md) in this vault and enable **Bases** under **Settings → Core plugins**.
3. Choose **Use existing notes** in setup. If you closed it, run **Library: Set up collections**. Check that the four folders below appear as the collections. If a path is missing, use **Choose** to select it. Select **Save folders** → **Continue** → **Skip pages** → **Done**. The example needs no keys or collection pages.

| Folder | Notes |
| --- | --- |
| `Library/Movies` | *Little Women* (2019) in Queue. *Clueless* (1995) and *Local Hero* (1983) marked Watched. |
| `Library/TV` | *The Good Place* and its first season. |
| `Library/Books` | *Little Women* by Louisa May Alcott at page 96 of 480. |
| `Library/Video Games` | *A Short Hike* in progress. |

## Check a result

| Action | Expected result |
| --- | --- |
| In **Library: Search**, enter `Little Women`. | A film and a book appear. Their files are in different folders. |
| Enter `kind:movie director:"Greta Gerwig"` in the same window. | Only the 2019 movie matches. |
| Open `Friday Night.base`. | **Library posters** lists the three movies. The view filters by folder and `Type`. |
| Open the book in **Source mode**. | `Current Page: 96` and `Pages: 480` correspond to `Progress: 20`. |

The sample notes contain a small set of properties so you can inspect or edit them by hand. For a full catalog record with provider identifiers and artwork, [connect a service](../setup/services.md) and [add a title](../import/add.md) in the vault where you want to keep it.

[Search syntax](../search/syntax.md) · [Bases](../bases/bases.md) · [Properties and Markdown blocks](../reference/properties.md)
