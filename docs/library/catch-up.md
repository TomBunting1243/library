# Catch up

Use **Library: Open Books**, **Library: Open Games**, **Library: Open Movies** or **Library: Open TV** in Obsidian’s command palette. Select a prompt below the [collection counts](collections.md) to review matching titles one at a time. **Library: Open Library home** also groups waiting shows and games under **Continue**.

![Catch up with a suggested finish date, Grade, Skip and Save](../images/catch-book.png)

Each sheet shows your position in the list. **Done** closes the last screen. Closing early keeps saved answers. Use **Undo** in the notice to reverse an answer and bring the title back while the sheet is open. Newer changes can prevent Undo.

Library stores answers such as **No ending** against the note path in its plugin data. They follow your plugin settings if you sync those settings. Dates, ratings, statuses and playthroughs belong to the notes themselves.

## Books · Catch up

**Need a date** and **need a grade** count completed books separately. A book missing both appears once. Books with the newest `Date Last Read` come first, then titles in alphabetical order.

| Control | Effect on Save |
| --- | --- |
| **Finished** → **On a day** | **Date** writes a calendar day to `Date Completed`. Library starts with the saved finish date or suggests the day from `Date Last Read`, which may be the last highlight. |
| **In a month** | **Month** saves only the year and month, for example `2025-04`. Switching back to a day requires a full date. |
| **Don’t remember** | The default without a date or suggestion. Records an unknown date in plugin data. **This removes an existing `Date Completed` value** if the reading history allows the change. |
| **Grade** | Starts at the saved letter grade or **No grade**. A letter updates `Rating`. **No grade** dismisses a missing grade and leaves an existing rating in place. |
| **Skip** | Advances without saving. The book can return the next time you open Catch up. |
| **Save** | Applies both fields and advances. A day or month must be valid and no later than the current day or month. If the date conflicts with a recorded read, use **Edit finish…** on the book. |

The grade choices for books and games are **No grade**, A+, A, A−, B+, B, B−, C+, C, C−, D+, D, D− and F. Saving a specific day, month or grade clears the corresponding unknown answer. **All caught up** ends this list.

## Games · Sort played games

Open **played but not sorted**. Games qualify with a positive playtime, no completion date, a missing or zero `In Progress Count` and a status of Index, Backlog, Queue or Wishlist. Games already on Wishlist still qualify when **Wishlist for books and games** is off. Library compares the hours recorded in `Time Played` and `Steam Playtime Hours` on each note. It uses the larger value and shows the longest played first. **Under 6 minutes** denotes a displayed value under 0.1 hours.

![Sort played games with the four outcomes and Skip](../images/catch-games.png)

| Answer | What changes |
| --- | --- |
| **Finished** | Opens **Finished** and **Grade**. Choose **Don’t remember** (default) or **On a day** and a **Date** through today. **Back** discards these choices. **Save** adds a completed playthrough with an unknown start, sets `Status` to `Completed` and `Completion Percentage` to 100, and writes the finish date and rating if supplied. |
| **Still playing** | Starts an **In Progress** playthrough with an unknown start date. |
| **Stopped** | Adds an **Abandoned** playthrough with unknown dates. The game returns to Index unless a completed playthrough keeps it Completed. |
| **No ending** | Removes the prompt for this game in plugin data. Leaves the note alone. |
| **Skip** | Saves a skipped mark in plugin data. At **Caught up**, use **Go through … skipped** to return to these games. Skipping again leaves the mark in place. |

If Library cannot save a playthrough, check that the game is still in the selected Games folder and reopen the list. To check the game’s existing history, open its note and run **Library: Page actions…**.

All three playthrough actions clear the game’s queue position. A saved outcome clears the skipped mark. **Undo** restores it.

### Review skipped games

Games shows unsorted titles first. When only skipped games remain, the same row changes to **Review 1 skipped game** or **Review 3 skipped games**, depending on the count. Select it to reopen the skipped list, most hours first. Closing the sheet or choosing **Skip** again leaves those games available. Games you’ve since started, finished or marked **No ending** drop out. **All sorted** appears when no skipped games remain.

## Movies · Have you seen these?

The first list excludes films with a letter grade, a recorded watch date or rewatch, or a positive watch count. It also excludes future release dates and release phases other than Released when present. A Watched status alone can still leave a film in this list. Higher box office comes first, then earlier year and title.

![Little Women with On release selected for the watch date and Watched on set to Not recorded](../images/catch-seen.png)

| Control | Effect |
| --- | --- |
| **Watch date** | Optional. Choose a day through today, **Today**, **Yesterday**, **Last week** (seven days ago) or **On release** when the release day has passed and differs from the other choices. Use **A day earlier**, **A day later**, **A week earlier** or **A week later** to adjust it. |
| **Watched on** | Start with **Not recorded**. For **Service or format**, enter a **Name** or select a recent name. For **Theater**, select a theater note. A saved source appears read-only. See [Watched on and recent names](../notes/movies.md#watched-on). |
| **Seen** | Marks the film Watched (`Status: Completed`), saves a supplied day in `Date Completed` and a supplied source in `Theater`. A blank date leaves the watch undated. Choosing **Watched** under **Status** runs the same action. |
| **Not seen** | Records the answer in plugin data and clears any skipped mark. Leaves the watch history alone. |
| **Skip** | In the first list, saves a skipped mark. In a full pass, advances without recording a pass answer. |
| **Recorded watch** and **Next** | In a full pass, a previously logged watch has **Next** instead of the three answers. A single confirmed watch day appears read-only. **Next** records progress without logging another watch. |

After a successful **Seen** save, Library remembers a service or format in this vault on this device. Select **×** beside a suggestion to forget the name without changing a viewing. [Add theater…](../notes/movies.md#add-theater) creates a separate note. **Skip** and **Not seen** leave the theater in place. Neither saves a viewing or remembers a typed name.

**Status**, **Grade**, **Favourite**, **Quick note**, **Review**, playlist switches and **Add to playlist…** use the [note editing controls](../notes/controls.md). On a phone, expand **More** for the review and playlists. These edits save separately. **Skip** and **Not seen** keep them.

### All sorted

![All sorted with Status and Decade filters and the remaining movie count](../images/catch-pass.png)

**Go through … skipped** revisits skipped films independently of the filters. When only skipped films remain, the collection row opens them directly. Once both lists are empty, **Go through all movies · … left** opens the remaining full pass, including films with watch records.

Choose **Status** (default **Any status**) and **Decade** (default **Any decade**, newest available decade first) to narrow the full pass. Choose **Review 1 movie** or **Review 3 movies**, depending on the remaining count, to open the matches. **No matching movies** is disabled when the filters exclude every film. **Seen**, **Not seen** and **Next** record progress in this pass. When every match has an answer, **Start again · …** clears pass progress only for that selection. **Undo** reverses the reset.

## TV and Games · Waiting on you

Select **waiting on you** under **Continue** or on the collection page. In-progress shows and games move here when their latest activity, start or addition was more than 30 calendar days ago, or when no date is available. Home also checks dated episode activity. The description shows the age of the activity or **Not started**.

![Waiting on you for a show with Keep watching and the three status choices](../images/catch-waiting.png)

| Answer | Result |
| --- | --- |
| **Keep watching** or **Keep playing** | Returns the title to the active list through the day 60 days from today. Replaces any earlier hold in plugin data. |
| **Mark finished** | Starts the title’s normal completion action. Dismissing a finish prompt without saving keeps the title on screen. |
| **Back to backlog** | Changes the status to Backlog and ends an active game playthrough. |
| **Drop** | Sets a show to Abandoned or ends the game playthrough and sends the game to Index. |
| **Not now** | Advances for this visit only. |

[Collection pages](collections.md) · [Home and Now](home.md) · [Undo and recovery](../help/undo.md)
