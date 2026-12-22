# TV

Run **Library: Open TV** in Obsidian’s command palette, select **Watching**, and open a show to see its seasons, viewing progress and next episode. Choose a season to open its episode guide. You can watch, grade and review individual episodes directly from the guide.

![Show note with Up next, watched count and Mark S1 E1 watched](../images/tv-show-note.png)

## Show and season notes

A TV import creates a show note with `Type: tv` and `Series: true`, plus season notes with `Type: tv-season`. Each season contains its own **Episodes** section. Some libraries also have separate episode notes with `Type: tv-episode`. Library matches those notes to the guide by show, season and episode. Logging or reviewing an episode leaves that file structure intact.

| Control | What it opens or changes |
| --- | --- |
| Show status | **Watching**, **Queue**, **Backlog**, **Index** or **Finished**. **Library: Cycle TV status** steps through the first four in that order and returns to **Watching**. |
| **Grade**, heart, **Quick note** | Change the current show, season or episode. Each has its own grade, favourite and short note. |
| **Up next** | Open the named episode note or a detail sheet. The watched count shows progress through the show or season. |
| **Seasons** | Open a season by selecting its card. Where the card has controls, **Grade** and the heart apply to the season. **Review episode…** opens its episode picker. **Mark season watched…** opens the season form. The card’s three dots or context menu also offers **Edit dates…**. |
| **More** or **Library: Page actions…** | Show actions for the current level. Show actions can include **Add to playlist…**, **Change poster…**, **Change banner…** and **Update series…**. A season can have its own poster and **Update season…**. |
| Show or season name above the title | Follow the link back to the parent note. |

TV playlists live in the `Playlists` folder directly under the selected TV folder. For the default folder, that is `Library/TV/Playlists`.

**Next** in the show facts is the next scheduled broadcast. **Up next** is the episode Library suggests watching. **Library: Continue watching** opens the next episode note or its season without marking anything watched.

![Season note with the show link, progress, Review and the start of Episodes](../images/tv-season-note.png)

On a season, choose **Planning**, **Watching**, **Finished** or **Abandoned**. **Library: Mark season abandoned** changes that season’s status. A finished or abandoned season stops offering the usual next unwatched episode in its header.

## Log one episode

| To do this | Use |
| --- | --- |
| Record today immediately | Choose the named button, for example **Mark S1 E1 watched**, on the show, season or episode. The confirmation offers **Undo** and a shortcut such as **Review S1 E1**. |
| Choose a date before saving | On the show, run **Library: Log next episode…**, or use **Log next episode…** in **Page actions…**, **Quick actions…** or the tab menu. **Library: Log…** → **This note** on the show also opens the date form. |
| Choose a particular episode | Open the season’s **Episodes** list. Use the watch circle or **More** → **Episode actions…** → the episode → **Mark watched**. These record today. To choose a different date, use **Review…**. |
| Log from a separate episode note | Run **Library: Mark episode watched** to record today. Use **Library: Review episode** to include a date, grade or writing. |

![Mark episode watched with the selected episode, date shortcuts and Mark watched button](../images/tv-next-watch.png)

**Log next episode…** chooses the first unwatched aired episode in the most recently started season that still has one. Otherwise it looks for the first available episode in season order. It needs an actual named, dated entry. A total episode count alone cannot supply one.

In **Mark episode watched**, **Watched** starts on today. Enter a day up to today or use **Today**, **Yesterday**, **Last week** or **On release** when the air date is available and distinct from the other shortcuts. Single arrows move one day and double arrows move seven. **Mark watched** saves the date. **Cancel** exits without logging it.

## Episode actions

Select an episode title to open its note. Without a separate note, the detail sheet shows available facts including **Episode**, **Aired** or **Airs**, **Runtime**, **Status**, **Watched**, **Grade**, **Favourite**, **Summary** and **Your review**. Close the sheet to return to the guide.

![Episode actions for an unwatched episode with Grade, Review and Add to favourites](../images/tv-episode-menu.png)

| Guide action | Result |
| --- | --- |
| **Mark watched** or **Mark unwatched** | Set or remove the episode’s watch mark. Watch and review actions require an aired episode. |
| **Grade** in the row menu, **Grade…** in the episode actions picker or the grade pill | Choose A+ through D− or F. **Clear grade** removes an existing letter grade. The menu can still offer an existing grade before an episode airs. |
| **Review…** or **Edit review…** | Open the episode form with any saved writing. |
| Heart, **Add to favourites** or **Remove from favourites** | Change the episode’s favourite flag. |
| **Open in new tab** | Open an existing episode file from the row’s context menu. |

If the guide has no visible controls, run **Library: Page actions…** on the season and choose **Episode actions…**. Search by episode title or code. The picker shows watch status, date and grade when known.

### Review episode

![Review episode with Watched, Grade, Favourite and editable review text](../images/tv-review-form.png)

**Library: Review episode** opens a picker on a season and goes straight to the form on an episode note. **Review episode…** on a season card and **Rate & review** in an episode review block reach the same form.

**Library: Review next episode** picks differently depending on the active note. On a show it looks first for a watched episode without a grade, then falls back to the next unwatched episode. On an unfinished season it selects the first unwatched aired episode in that season. The title and code at the top identify the episode being edited.

**Watched** starts with the saved date or today. Choose **Grade** or **No grade**, set **Favourite** if shown and edit **Review**. **Save** records the watch date even if the review is empty. It edits the current episode record. It does not add a second screening. To write about the entire show or season, use its **Series Review** or **Season Review** section in Markdown.

### Where the episode is saved

| Episode location | Saved result |
| --- | --- |
| In the season guide | The season can hold `ep-2-watched`, `ep-2-rating` and `ep-2-favorite` for episode 2. A written review goes under that episode’s `#### Review` heading with its watched date and grade. When this block holds the grade, later grade edits change the block. |
| Separate episode note | The note holds `Date Watched`, `Completed`, `Rating`, `Favorite` and `## Review`. When saving an episode review, Library moves an existing matching inline review from the season to the episode note. |

If a review save cannot be confirmed and **Copy draft** appears, copy the writing before closing and check both files. If copying fails, the form selects the text for manual copying. **Retry recovery**, when offered, tries to restore the earlier notes. **Discard draft** closes without keeping the draft. After copying, this button becomes **Close**.

### Change a date or mark unwatched

![Watched menu on a separate episode note with Change date and Mark unwatched](../images/tv-episode-date-menu.png)

On a separate episode note, choose **Watched** → **Change date…** or **Page actions…** → **Change watched date…**. In **Watched on**, set **Date watched** to today or earlier and choose **Save**. **Cancel** leaves the date alone. This changes only `Date Watched`. It requires a single date on the episode itself. A second date in the season guide can prevent the edit. For a guide-only episode, change **Watched** in **Review…**.

**Watched** → **Mark unwatched** or **Library: Mark episode unwatched** clears the episode note’s watch date and sets `Completed` to `false`. A status of `Completed`, `Complete` or `Finished` changes to `Unwatched`. A custom status and the review stay in place. On a guide-only row, **Mark unwatched** removes its explicit date. Library refuses that removal if a review date, grade, play count or finished season would still count the episode as watched. A finished season can count episodes aired on or before its recorded finish date as watched. On a separate episode note, an explicit `Completed: false` with no watch date overrides these indications. **Undo last change** reverses the most recent Library change.

## Mark season watched

![Mark season watched with the remaining episode count, grade, dates, Cancel and Mark watched](../images/tv-whole-season.png)

On an unfinished season, run **Library: Mark season watched…**. The season header or **More** menu, **Page actions…**, the tab menu and the season card on the show all open the same form. The count tells you how many aired episodes will receive the finish date. If none remain, only the season will change.

| Field | Default and effect |
| --- | --- |
| **Grade** | Current season grade or **No grade**. A selected letter grade applies to the season. **No grade** keeps an existing grade. |
| **Started** | Existing start date or the earliest known air date through today. Optional. |
| **Finished** | Existing finish date, otherwise the latest known air date through today, or today if none is available. Required. Use a date no earlier than **Started** or the latest remaining aired episode, and no later than today. The form shows the earliest eligible date if you choose an earlier day. |
| **Mark watched** | Finish the season and give each remaining aired episode the selected finish date. Existing watched episodes keep their dates. Future episodes are skipped. Missing or conflicting air dates can block the save. |

Press Enter to submit, or choose **Cancel** to close the form. If you changed a field, choose **Keep editing** or **Discard changes**. If two properties for the same date disagree, check the season’s Properties before trying again. **Undo** restores the season and affected episode notes together.

To reverse the season action, select **Undo** on the confirmation or open [Recent changes](../help/undo.md) before reloading Library. Changing only the season’s finish date leaves the episode dates in place.

## Finish a show or season

Choosing **Finished** in the status menu opens **Mark finished** when the note lacks a completion date. A show with all episodes watched can also offer **Mark finished** in the header. Set **Finished**, choose an optional **Grade**, enter an optional **Review** and select **Mark finished**. Use the calendar, the arrows for one or seven days, or **Today**, **Yesterday** and **Last week**. **On release** appears for an eligible first air date that differs from the other shortcuts. **Default finish date** sets the initial date to today or the eligible release day.

Completing a season this way sets its status and completion date. Use **Mark season watched…** to give all remaining aired episodes the same watch date. To record different dates, open **Review…** for each episode and set **Watched**.

Finishing a show also finishes eligible seasons without assigning them the show’s finish date. Abandoned seasons and seasons with a future premiere stay as they are. **Rate seasons** offers eligible ungraded seasons, including ones already finished.

- Choose a **Grade** to enable **Next: Season 2** or the corresponding next season, then **Save** on the last one. Set **Favourite** and enter a **Review** for each season as needed.
- **Skip** passes over the grade and writing for this season. The season can still become finished. **Cancel** stops the pending show and season changes.
- Expand **Episodes** to change an episode’s grade, use **Add to favourites** or **Remove from favourites**, or open **Review episode**. These edits save separately from the pending season grades.
- On a finished season with no grade, **Finish season…** opens the same controls for just that season. A grade is required to **Save**.

## Dates and history

- **Edit dates…**. Choose **Dates…**, **More** → **Edit dates…** or **Library: Edit TV dates…** on a show or season. Change or clear **Started** or **Finished**, then select **Save**. The finish date must be on or after the start date. Episode dates and status stay the same.
- **Quick actions…**. On a completed show or season, edit **Finished** to correct a single unambiguous finish date immediately.
- **Mark season watched…**. This uses the existing season finish property or creates `Date Completed` if the note has none.

**Edit dates…** uses existing date properties first. For a new pair it writes `SeriesStarted` and `SeriesFinished` on a show, or `season-started` and `FinishedWatching` on a season.

**History** lists dated episodes newest first. Select a title to open the episode. **Air dates** groups original broadcasts by month. Its arrows move between months with entries. **In this season** on an episode note links to the season and nearby episodes.

## New episodes

Automatic checks are off by default. After setting up TMDB, turn on **Settings → Library → Metadata services → Check for new TV episodes**. This sends show IDs from your selected TV collection to TMDB. Library includes shows in **Watching**, **Queue**, **Backlog** and **Finished** when they have a `tmdb_id` and a blank, returning, in-production or planned airing status.

The first check starts about 20 seconds after the workspace opens. Library checks once per local calendar day and retries failed checks hourly. Results stay on this device. The check leaves the Markdown guides unchanged.

The show’s **Next** date can appear up to 30 days ahead, or 180 days for a season premiere.

**New episodes** on Home compares the latest regular episode aired in the past 90 days with the furthest episode watched. **3 new** means the latest episode number is three beyond that point in the same season. **Season 2 is out** appears when the next season has begun after you finished the previous one. Select a title to open the show. A **Checked … days ago** label appears after three days without a fresh check.

Run **Library: Update series** on the show or **Library: Update season** on its season to compare the notes with TMDB. **Changed** shows up to eight differences and a count of any others. **Save** applies changes to existing notes, including new entries in a supported episode guide. **New** items marked **not added** require separate files. **Removed on TMDB** flags missing catalog entries without deleting your notes. **Mark checked** records the check when nothing changed. **Try again** repeats a failed request.

[Add shows and seasons](../import/add.md) · [Review catalog changes](../import/updates.md) · [Browse viewing history](../library/history.md)
