# Select and reorder titles

Open **Library posters** or **Library up next** in a Base to edit one title or select several. For a saved order, open **Library up next** for the queue or **Library best of the year** for year ranks. Each change updates the title note. Other Bases that use the same property reflect the change.

![Two selected poster cards with the title count and batch actions](../images/bases-selection-bar.png)

## Open or edit one title

Click or tap a poster, queue row or timeline event to open its note. Command-click, Ctrl-click or middle-click opens it in a new tab. When you use **Back** in the original tab, Library can return to the same title in the same view.

| Control | Effect |
| --- | --- |
| **…** on a poster or queue row | Open the quick sheet for a supported title. From an open title note, run **Library: Quick actions…**. |
| Long press on a touch screen | Hold the card or row still for half a second outside selection mode. This opens the quick sheet when available or the file menu otherwise. |
| **+** (Queue) on a poster | Move an eligible title from **Index** or **Backlog** to **Queue**. This also works for books and games on **Wishlist** even when the setting is off. Playlist posters omit this button. |
| Right-click | Open the file menu. Queue rows and ranked titles can include movement commands. |
| **Remove from Queue**, **Remove from Backlog**, **Remove from Wishlist**, **Remove from Upcoming**, **Remove from Watched**, **Remove from Finished** | The matching action returns the title to `Index`. The note remains in the vault. Completed movies use **Watched** and other completed titles use **Finished**. |

An existing lowercase `status` follows a status change. Resolve any conflict between `Status` and `status` before editing. A matching tag such as `Status/Queue` can follow a title out of Queue. Other tags stay in place. Leaving a queue or backlog clears the corresponding position. Use **Undo** in the notice to reverse a saved change.

## Select several titles

Choose **Select** in the Base toolbar, then click or tap each title. Tap again to deselect. Shift-click starts a selection or extends it from the last title you toggled through the current view order. Selections belong to the tab and survive scrolling. Choose **Done**, press **Escape** after closing any open menu, or choose **Select** again to clear them.

The button appears when the first result is selectable and the toolbar is visible. Batch edits work in the standard Movies, TV and Games folders while they are selected, and in the selected Books folder, including a custom one. Custom Movies, TV and Games folders still support [queue moves](#move-a-queue-row) and [year ranks](#rank-titles-for-a-year). Seasons, episodes, playlists and timeline events do not support these batch actions.

| Action | Result |
| --- | --- |
| **Set status** | Choose a status common to all selected titles. **Watched** for a movie selection and **Finished** for other selections both save `Completed`. |
| **Add to queue** | Adds eligible titles to the end of each collection’s queue in selection order. Titles already queued with a valid position keep their places. |
| **Add to playlist** | Choose a playlist to add its link to each title’s `Playlists` property. Available for a selection of only movies, only books or only games. Existing memberships stay in place. |
| **Favourite** | Sets `Favorite: true` for the selection. If all are already favourites, clears the favourite flag for all. |
| **Copy** | **Copy as list** puts titles and available years on the clipboard. **Copy with grades** includes letter grades and requires at least one grade. Neither changes notes. |

Every medium offers **Index**, **Backlog**, **Queue** and its completion status. TV adds **Watching**, books add **Reading**, and games add **In progress**. With **Settings → Library → Collections → Wishlist for books and games** on, **Wishlist** is available when every selected title is a book or a game. An option marked **· one at a time** requires an individual edit. This includes completing a title without a completion date, completing a game and changing into or out of a game’s **In progress** status. Finish a book in **Reading** individually even if it has an earlier completion date.

For more than 50 notes, review the count and choose **Change** to confirm. A successful batch offers one **Undo**. If a title or collection changes while you are selecting, choose **Done**, review the notes and select the titles again.

## Desktop keyboard controls

Focus a poster or queue row with Tab. Use the row itself for navigation and the grip for a year rank.

| Key | Effect |
| --- | --- |
| Arrow keys | Move between posters. Up and Down move between queue rows. |
| Home or End | First or last poster in the row, or first or last queue row. |
| Command-Up or Command-Down | First or last title in the view. |
| Shift plus an arrow | Extend the selection in that direction. |
| Enter or Command-Enter | Open the note here or in a new tab. |
| Space | Open the quick sheet. While selecting, toggle the focused title. |
| G or S | Open the quick sheet at grade or status when available. |

## Move a queue row

Open **Library up next** and filter to `note.Status == "Queue"`. Clear any temporary search so the rows you want to move are visible. Drag a row by its six-dot grip. On touch screens, hold the grip still for a quarter of a second before dragging. Release to save. Press Escape to cancel a drag.

![Three numbered movie rows, each with a drag handle](../images/bases-queue-handles.png)

| Destination | Context menu | Keyboard with the row focused |
| --- | --- | --- |
| One position earlier or later | **Move up** or **Move down** | Alt-Up or Alt-Down |
| First or last ranked place | **Move to top** or **Move to bottom** | Alt-Shift-Up or Alt-Shift-Down |

On Mac, use Option for Alt. The menu shows only available destinations. A move stays inside its Base group. Move a title from **Not ranked** into the numbered section to give it a position. A numbered title cannot move below an unranked one.

Row numbers show display order. With stored `Queue Position` values of 10, 20 and 30, moving the first row down one place writes 25 to that note. The other two values stay unchanged. A move to an end normally uses one less than the first or one more than the last value.

When positions tie or differ by less than 0.000001, **Order needs tidying** appears. Choose **Tidy** to number the entire result set from 1 in displayed order, including unranked entries across groups. Clear temporary filters first if you intend to renumber the whole queue.

## Rank titles for a year

Open **Library best of the year** and filter to the full set of finished titles for one year and medium. A note has one `Year Rank` shared by every Base. Ranking a filtered subset can duplicate ranks held by hidden titles.

![Two ranked movies and one more with a Rank button](../images/bases-ranking-controls.png)

| Control | Result |
| --- | --- |
| **Rank** | Inserts a title after the last ranked entry with an equal or better grade or no recognized grade. An ungraded title joins at the end. |
| Grip | Drag a ranked title, or focus its grip and press Up or Down. Shift-Up and Shift-Down move to the ends. Touch uses the same quarter-second hold as the queue. |
| Right-click a ranked title | Use **Move up**, **Move down**, **Move to top** or **Move to bottom**. **Remove rank** clears the title’s rank and keeps its finished status. |
| **Tidy ranks** | When two or more ranked titles have ties, gaps or fractional ranks, save consecutive ranks in the current order. Unranked titles stay unranked. |

A ranking change writes `Year Rank` to every affected note so the ranked list runs from 1 to the last place. Use **Undo** in the notice to restore the prior ranks.

## When order controls are missing

Queue and rank edits work in standard and custom folders selected for Movies, TV, Books and Games. Check the whole result set. A single ineligible row can hide the controls for the entire view.

- A positive Base result limit disables queue and rank edits even when the results fit. Remove `limit` to edit the order.
- Each note must appear once and have a supported `Type` and `Status`. Movies and games must sit directly in their collection folder. Books and TV shows can sit in subfolders. Exclude seasons, episodes, playlists and unrelated notes.
- Check the stored property in the note. A formula that displays a position cannot replace the saved value. Keep the spelling `Queue Position` or `Year Rank` and resolve conflicting property names.
- Queue rows require `Status: Queue` and a numeric or blank `Queue Position`. A grip needs at least two rows in its group. With **Playlist order (read-only)** enabled, move titles in the playlist instead.
- Ranks require `Completed` and a blank or positive numeric `Year Rank`. Books also accept `Read`. Zero is invalid. A missing rank puts the title in the unranked section.
- If another edit interrupts a move, reopen the Base to check the current order. Use **Retry** if offered for a failed queue change. A partial change can offer **Undo** for the saved portion while preserving newer edits.

[View options](views.md) · [Title controls](../notes/controls.md) · [Undo and recovery](../help/undo.md)
