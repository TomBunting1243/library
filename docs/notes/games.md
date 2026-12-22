# Games

Run **Library: Open Games** from Obsidian’s command palette and select a game to manage its platform, playthroughs and reviews. Select **Playing** in the Games collection to see games in progress. On an open game, run **Library: Page actions…** to see the available commands even with the header hidden.

![A game in progress with its platform, hours played, Playthroughs link and Log session button](../images/games-playing-header.png)

**Playthroughs**, **Journal** and **Screenshots** jump to sections when present. **Quick note** edits the short note near the top of the page. The developer, release year, genres and any Metacritic or IGDB scores come from the game’s properties. The platform beside the status is your choice of hardware.

The full set of actions below applies to games in `Library/Video Games`. In a different configured Games folder, check **Page actions…** for the actions available on that file. In that folder, a game with no prior playthrough can offer **Start playing…** from **Queue**, **Backlog**, **Wishlist** or **Index**, even if Wishlist is off. An active game can support **Log session…** without the full status, artwork or playthrough menus.

## Status and starting a playthrough

Choose a status from the header, **Quick actions…**, **Library: Set status…** or **Set status** on a single game file. Selecting the current status leaves the game unchanged.

**Settings → Library → Collections → Wishlist for books and games** is off by default. Turn it on to offer **Wishlist** for new games and status changes. If you turn it off later, you can still find existing entries with `kind:game status:Wishlist`, start playing them or move them to another list.

| Choice | Result |
| --- | --- |
| **Queue** | Adds the game to the list of titles to play next. |
| **Backlog** | Sets aside a game you already have for later. |
| **Wishlist** | Records a game you want to get. |
| **Index** | Keeps the game in the catalog outside those lists. |
| **In progress** | Opens **Start playing** or, for a finished game, **Play again**. |
| **Finished** | Opens **Finish playthrough** for an active game. From an unplayed status it opens **Log finished** to record a completion with an unknown start. |

During a playthrough, choosing **Queue**, **Backlog**, **Wishlist** or **Index** asks you to confirm the move. For example, **Move to Backlog?** lets you set the **Stopped** date and add optional **Notes**. **Cancel** leaves the playthrough running.

**End and move** records the playthrough as **Abandoned** on the selected date and moves the game to the chosen list. Library keeps the run’s hours and notes and any earlier completions. One **Undo** reverses both changes. To remove the active row, use **Discard playthrough…** in **More** or **Page actions…**.

![Start playing with a start date, platform selector and notes](../images/games-start-playing.png)

Choose **Start playing…** or **Play again…** in the header. Only one playthrough can be active.

| Field | Starting value and effect |
| --- | --- |
| **Started** | Today. Choose a day from the end of the previous playthrough through today. Saves `Date Started`. |
| **Platform** | Appears when the game lists platforms or has a primary platform. Starts at `Primary Platform` or **Not set**. A selection changes the title’s primary platform. |
| **Notes** | Optional. Adds a dated **Started** entry below the playthrough table. |

**Start** or **Start playthrough** creates a numbered **In Progress** row with zero hours, updates `In Progress Count` and removes the queue position. **Play again…** keeps earlier rows and the title’s accumulated play time.

For dates, **Today**, **Yesterday** and **Last week** fill the day. Single arrows move one day and double arrows move a week. You can also use the calendar. Dates cannot be in the future.

## Log session

Select **Log session…** while playing or run **Library: Log session…**. A session adds time to the active playthrough.

![Log session showing Played, Hours and Notes with a decimal duration](../images/games-log-session.png)

| Field | What to enter |
| --- | --- |
| **Played** | Today by default. Choose the start date or a later day, up to today. |
| **Hours** | Required duration of this session in decimal hours. The stepper moves by 0.25. The minimum accepted duration is 0.005 hours and Library rounds to hundredths. |
| **Notes** | Optional writing for this session. Use headings of level three or deeper within the entry. Keep playthrough headings and tables outside it. |

Enter `0.5` for 30 minutes. With no previous sessions, **Save** brings the playthrough to 0.5 hours. Each save counts separately, including two sessions with the same date and duration.

Library adds the time to the current row and `Time Played`, sets `Last Session Date` to the day entered and keeps a sorted list of distinct days in `Played On`. A backdated entry can change **Last Session Date** to an earlier day. The header rounds logged hours to one decimal place.

### Finish from the session form

For eligible games in a configured folder, **Action** offers **Log session** and **Finish this playthrough** when Library can verify the run against its sessions. Save the session first or clear **Hours** and **Notes** before switching. An edited date carries over.

Select **Finish this playthrough**, set **Finished** on or after the latest session and press **Finish playthrough**. The same [first-finish date choices](#finish-playthrough-and-log-finished) apply. This closes the run with the date alone. It adds no session, hours, grade or review.

## Playthroughs and session journal

![One playthrough in progress with 0.5 hours logged and the note from the session journal](../images/games-playthrough-table.png)

The **Playthroughs** table gives each run a number, **Outcome**, **Started**, **Finished**, **Days**, **Hours** and **Grade**. Scroll sideways on a narrow screen for the last columns. **Days** measures elapsed calendar days. **Hours** counts logged play time for that run. A same-day playthrough can have zero days and several hours.

**Session journal** shows dated entries below the table, most recently saved first. Even a session without notes gets an entry. To correct the prose, edit the text under its heading in Markdown. Changing prose leaves the recorded hours and dates alone.

### Finish playthrough and Log finished

Choose **More** → **Finish playthrough…** or **Set status…** → **Finished**. For a game without a running playthrough, use **Finished** to record a past completion directly.

![Finish playthrough with separate Review and Notes fields](../images/games-finish-playthrough.png)

| Field | What changes |
| --- | --- |
| **Finished** | Sets the end of the run. Include the start and every recorded session in the date range. The first finish starts on today or an eligible release day, according to **Default finish date**. Later runs start on today. |
| **Platform** | On **Log finished**, selects the primary platform if choices exist. For an active run, change it from the game header. |
| **Grade** | Starts at the current title grade or **No grade**. A through D each have plus and minus variants. F is also available. Choosing a grade writes it to the row and `Rating`. **No grade** leaves this row ungraded and preserves an existing title rating. |
| **Review** | Blank initially. Adds text to the game’s **Review** section. |
| **Notes** | Blank initially. Adds a dated **Completed** entry for this playthrough. |

For a first finish, **On release** appears when there is an exact release day through today that differs from the other shortcuts and is on or after the recorded start and sessions.

**Save** records `Status: Completed`, `Date Completed` and `Completion Percentage: 100`. A direct **Log finished** creates a completed row with unknown start, elapsed days and hours. To include time from the last session of an active run, save it before finishing.

### Edit dates, abandon or discard

These actions are in **Page actions…** and **More** during an active playthrough.

| Action | Fields and result |
| --- | --- |
| **Edit playthrough dates…** | **Started** opens at the recorded start. **Save** changes the active row and `Date Started`. The new start must include every session and cannot precede the previous run’s end. It does not move individual session dates. |
| **Abandon playthrough…** | Set **Stopped** (today by default) and optional **Notes**. **Abandon** keeps an **Abandoned** row with its end date and hours. The title returns to **Finished** if an earlier run was completed, otherwise **Index**. |
| **Discard playthrough…** | Check the run number and start date. **Then** starts on **Backlog**. You can also choose **Queue** or **Index**. **Wishlist** appears when enabled. **Discard** removes the active row and applies that status. Existing notes and accumulated `Time Played` remain. |

To reverse a mistaken save, use **Undo** on the notice. Discarding a playthrough does not undo its individual sessions. If Library reports conflicting history, compare the active row and journal with `Date Started`, `Played On` and `Time Played` before logging again.

## Platform, Downloaded and Length

Run **Library: Quick actions…** for the following controls. Changes save to the game note as you make them.

| Control | Effect |
| --- | --- |
| **Platform** | Lists frequently used platforms and the current choice. **No platform** indicates an empty value. **Other platform…**, the header’s platform button and **Page actions…** → **Set platform…** open the searchable picker. Choose a known platform or type a new name and select it. Only `Primary Platform` changes. |
| **Downloaded** | Sets `Downloaded: true` or removes the property when switched off. This only records the installation state in the note. |
| **Length** | Appears when no positive `HLTB Main` estimate exists. Enter the estimated main story length in hours. The stepper moves by half an hour. Press Enter or leave the field to save a positive number. |
| **Look up** | Opens the saved `HLTB URL` or searches HowLongToBeat in a browser using the game title. Enter the estimate in **Length** yourself. |
| **Played** | Can show the most recent finish on a finished game. Changing it saves immediately for an unambiguous date stored only in properties. A verified playthrough finish appears as read-only text with the label **Recorded in playthrough history**. |

The progress indicator compares your logged `Time Played` with `HLTB Main` when available. Reaching the estimate leaves the run active.

## Grade, review and artwork

**Library: Grade…** changes the title grade on a finished or already graded game. **Clear grade** removes the title rating. **Library: Toggle favourite** changes `Favorite`. **Library: Quick note…** edits the short note for the entire game.

**Library: Edit review…** opens existing review prose. **Save** replaces that prose and sets `Review Added: true` for a nonempty review. **Cancel** or Escape with unsaved edits offers **Keep editing** or **Discard changes**. Session notes and grades remain in the history.

For an IGDB match, **Change poster…** and **Choose screenshots…** request artwork from the catalog. Check **Save in** for the destination, a `Screenshots` folder beside the game note. Select screenshots in the desired order. Select a numbered image again to remove it from the selection. The button shows the count, for example **Use 2 screenshots**. Choose it to save or **Cancel** to leave the note unchanged. Library saves local JPEGs and appends embeds under **Screenshots** in selection order. Existing images stay in place. Use **Undo** before editing the note or its new files to reverse the import. **Update info…** opens the catalog preview for metadata changes.

## Related controls

- [Title actions and quick notes](controls.md)
- [Posters and screenshots](../import/artwork.md)
- [Game history and timeline](../library/history.md)
