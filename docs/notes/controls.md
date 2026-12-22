# Page actions

Open a title note in Obsidian and run **Library: Page actions…** from the command palette to search the actions available for that file. In Reading view and Live Preview, the [media header](#when-the-header-is-hidden) puts the most common actions beside the cover when enabled.

![Movie header showing Queue, favourite, More, Quick note, Playlist, Stills and Log watch](../images/controls-header.png)

| Where | What you can do |
| --- | --- |
| **Reading view** | Use the header, rendered sections and the pane’s **Jump to section** menu. |
| **Live Preview** | Use the header while editing the note’s Markdown. In **Review**, press Return twice between paragraphs to insert a blank line. Move the cursor out of a block to see its rendered content. |
| **Source mode** | Edit the properties, callouts, headings and fenced blocks as text. Use the command palette for supported actions without the header. |
| File or internal link context menu | Right-click a recognized file or link for **Quick actions…** and available logging, **Set status**, **Grade**, **Favourite**, **Quick note…** and **Add to playlist…** commands. The playlist picker can open the target note first. |

Select two or more title notes, then right-click the selection. **Set status for … notes** appears when every selected note supports a common status. Including an unrelated file can hide the command. The submenu lists only shared choices. Right-clicking a supported external catalog URL instead offers **Add to Library…**.

## Media header

The main button follows the title’s current activity. For example, a Movie with a recorded viewing offers **Log rewatch…**. A control with a down arrow opens a menu. A plain value can be read-only, especially on notes in a selected folder with limited editing support.

| Control | Effect |
| --- | --- |
| Current status or **Set status** | Opens available states with the current one checked. **Library: Set status…** opens a searchable list. A Movie shows `Completed` as **Watched**. Other titles can show it as **Finished**. A Game in progress has separate playthrough actions in **More**. |
| **Watched** with an episode date | **Change date…** edits the viewing date. **Mark unwatched** clears the watched state. |
| **Grade** or a letter grade | Opens **A+** through **D−**, plus **F**. **Clear grade** removes an existing grade. **Library: Grade…** accepts a typed grade. Enter `A` and press Return to select **A**. |
| Heart, **Add to favourites** or **Remove from favourites** | Toggles the `Favorite` property immediately. **Library: Toggle favourite** does the same. |
| **Platform** or current platform | Sets a Game’s `Primary Platform` from the list. **Other platform…** opens the full picker. |
| **Quick note** | Opens the short Markdown editor described below. A marked button indicates existing text. |
| **Playlist** | Opens the playlist picker when the title has no memberships. Otherwise select a checked playlist to remove the title or choose **Add to playlist…**. Available on supported titles, excluding individual seasons and episodes. |
| **Stills** or **Banner** | On a Movie, opens the image chooser or a menu with **Browse stills…** and **Change banner…** when both are available. |
| **More** (three dots) | Opens additional actions, including **Edit properties**. Use **Hide properties** to collapse the property editor again. |

Grading generally appears after completion, after watching an episode or when a grade already exists. A book marked Read also qualifies. The grade is personal. A Rotten Tomatoes, Metacritic or IGDB score displayed with the title comes from the note’s catalog data.

**Reading log**, **Highlights** and **Notes** on Books and **Playthroughs**, **Journal** and **Screenshots** on Games jump to matching headings when present. TV can show **Review**, a specific episode to review, **Calendar** or **Dates…**. **Calendar** jumps to the section. **Dates…** edits dates. Select a linked name to open its [reference page](../library/references.md) or a linked fact to search the library. [Header links](../customize/appearance.md#header-links) control external destinations.

## Page actions and More

![Searchable actions for the active Movie note with its header hidden](../images/controls-page-picker.png)

**Library: Page actions…** includes primary actions and shortcuts as well as additional tools from **More**. Type part of an action’s name and press Return. Escape dismisses the list. If you change notes or edit the file while the picker is open, reopen it to get the current choices.

| Available on | Additional actions |
| --- | --- |
| [Movies](movies.md) | **Log watch…**, **Log rewatch…** or **Log viewing…** opens the viewing form. **Browse stills…** opens available images. **Stills** in the menu jumps to the existing section. |
| [TV](tv.md) | **Continue watching** and **Log next episode…** follow series progress. **Review next episode…**, **Review episode…** and **Episode actions…** open episode tools. **Mark season watched…**, **Finish season…**, **Mark season abandoned** and **Edit dates…** manage the season. Episode files offer **Mark episode watched** or **Mark episode unwatched** and **Change watched date…**. |
| [Books](books.md) | **Update progress…**, **Log finished…**, **Read again…** and **Edit finish…** follow the reading state. **Make a note from a highlight…** needs an available highlight under **Highlights**. |
| [Games](games.md) | **Start playing…**, **Log session…** or **Play again…** follows the current run. An active run offers **Finish playthrough…**, **Edit playthrough dates…**, **Abandon playthrough…** and **Discard playthrough…**. **Set platform…** records the platform you play on. **Choose screenshots…** requires an IGDB ID. |
| Movies, Books and Games | **Edit review…** replaces the review text when you save. A nonempty review sets `Review Added: true` and can clear a matching review reminder. The title’s status stays the same. To include a Markdown table, edit the note directly. A table without its own heading can prevent the form from replacing the review. **Update info…** checks the catalog for changes. |
| TV shows and seasons | **Update series…** or **Update season…** checks TV metadata. The menu can include the time since the last check. |
| Titles with artwork support | **Change poster…** opens the artwork picker. Check **Save in** for the destination before choosing a local image. Movies and shows can also offer **Change banner…**. Catalog images and [metadata updates](../import/updates.md) can require a provider connection. |
| Editable files | **Edit properties** reveals Obsidian’s properties or takes you to the top of the source. **Delete note…** asks before moving the file to the trash. Choose **Cancel** to keep it or **Delete** to confirm. |

## Quick actions

Run **Library: Quick actions…**, choose **Quick actions…** from the file menu or use the three dots on a supported library card. The sheet identifies the title and can show a short summary. Each change saves separately. Closing the sheet keeps saved changes.

![Quick actions with an empty Quick note field and the Friday night playlist switch on](../images/controls-quick-actions.png)

| Field | How it saves |
| --- | --- |
| **Status** | On desktop, select a segment or use the arrow keys to move between statuses. On mobile, the standalone Quick actions sheet uses the native **Status** picker. For an active [game](games.md), moving to Queue, Backlog, Wishlist or Index asks you to confirm before ending the run. |
| **Watched**, **Finished** or **Played** | On a completed title, change an editable date directly, step by one day or week, or choose **Today**, **Yesterday** or **Last week** (seven days ago). Dates from a book’s rereads or a game’s playthroughs appear as read-only text. Library hides dates it can’t verify. |
| **Grade**, **Favourite** | Select a grade or **No grade** to clear it. Toggle the heart setting to change favourite status. |
| **Downloaded** | For Games, marks `Downloaded` true. Turning it off removes the property. It doesn’t install or remove a game. An incompatible property value disables the switch. |
| **Platform**, **Length** | Choose a Game platform. If the main length is missing, enter positive **Hours** in **Length** and press Return or leave the field to save `HLTB Main`. The step is half an hour. **Look up** opens HowLongToBeat at the saved URL or searches by title. |
| **Quick note** | Choose **Done** to save and close. Moving out of the field also saves. To save while you type, press Command+Return on Mac or Ctrl+Enter on Windows. If the save fails, the sheet stays open so you can copy your draft. |
| Playlist names | Turn off a switch to remove the title from a playlist. **Add to playlist…** lets you [choose a playlist or create one with this title](../library/playlists.md#add-from-a-title-note). |
| Main action and **Delete note…** | The main action opens the applicable logging or review flow. **Delete note…** opens the same trash confirmation as **More**. |

For Books and Games, turn on **Settings → Library → Collections → Wishlist for books and games** to offer **Wishlist** as a new status. The setting is off by default. Turning it off later keeps existing Wishlist titles visible. You can edit their other fields or move them to another status.

## Quick note

Choose **Quick note** in the header or run **Library: Quick note…**. Enter just the text. Return starts a new line. Click **Save** or press Command+Return on Mac or Ctrl+Enter on Windows. Closing with unsaved edits offers **Keep editing** or **Discard changes**.

![Separate Quick note editor for a TV show with its Save button](../images/controls-quick-note.png)

Entering `Watch the commentary next.` on a title without a Quick note creates this callout above the first heading.

```markdown
> [!quick-note] Quick note
> Watch the commentary next.
```

The editor opens the text in the callout, the `## Quick note` section or the older `Quick Note` property. If one copy is empty, the editor uses the copy with text. If the property and the body contain different drafts, Library stops before saving. Open the note in Source mode, combine the text you want to keep in the body and remove the duplicate property. Saving an edit moves the text to the body and removes the old property. Saving empty text clears the writing. An empty heading or hidden placeholder can remain.

Keep a blank line between the callout and other quotations. Use `###` or smaller headings inside Quick note. If Library finds competing sections, ambiguous callout markers or a non-text property, inspect the Markdown before editing. If it can’t confirm a save, use **Copy draft** before reopening the file. **Discard draft** gives up the unsaved copy. Use **Undo** in the save notice to reverse a confirmed change while it’s still available.

## When the header is hidden

For plain files, turn on **Settings → Library → Notes and logging → Markdown only for new media notes** before adding titles. New notes keep their properties and ordinary Markdown and omit Library and Bases blocks. Existing notes and indexes stay as they are. An automatic header can still appear above plain Markdown. You can open a title and run **Library: Page actions…**. The folder, note type and recorded activity determine which actions appear.

Under **Settings → Library → Media pages**, choose what appears in Reading view and Live Preview. These switches leave the files unchanged.

- Turn on **Automatic headers and widgets** to see the header and controls on supported notes. Turn it off to hide them while keeping embedded views available.
- **Interactive Library blocks** controls embedded views, including Home and collection pages. Turn it off to see their code.
- **Plain view for media notes** hides the header and widgets and shows Library blocks as text on media notes. Turning it off restores your other display choices.

You can still use **Library: Page actions…** or direct commands such as **Library: Add to playlist…** on eligible files. Assign shortcuts under **Settings → Hotkeys**. These note commands have no default shortcut.

If an action is missing, check the active file, its media folder, its type and its current status. A show or season may have page actions with only a few personal controls. For hidden properties, use Obsidian’s property display setting or switch to Source mode.

[Appearance and shortcuts](../customize/appearance.md) · [All commands](../reference/commands.md) · [Undo and recovery](../help/undo.md)
