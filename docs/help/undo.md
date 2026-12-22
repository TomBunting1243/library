# Recent changes

Run **Library: Recent changes** in Obsidian’s command palette to undo a particular Library action in the current session. For the latest available action, run **Library: Undo last change**. When a save notice offers **Undo**, you can use it immediately.

![Recent changes showing Undo for Press Reset and Changed since for Character Limit](../images/undo-recent.png)

## Which changes can I undo?

The list holds up to 50 recorded actions on this device, newest first. A row names the change and shows its age. The button belongs to that action. You can select an older row directly. A successful Undo removes the row. Library has no matching Redo command.

**Library: Open Now** shows the three newest entries under **Recent changes**. If there are more, **See all** followed by the count opens the full list. The usual save notice lasts eight seconds. Its recorded action can stay available after the notice disappears.

| Where you made the change | Where to undo it |
| --- | --- |
| A note control with a recorded **Undo** | Use the notice or its row in **Recent changes**. For example, undoing a grade change restores the previous rating. |
| Movie viewing | Undo the viewing to restore the movie note. A separately created theater stays in the vault. Undo leaves recent names on this device. To remove a remembered service or format from the list, use **×** beside the name in [Watched on](../notes/movies.md#recent-names). Forgetting a suggestion leaves saved viewings intact. |
| Checkup | One **Undo** reverses one answer, including a group dismissal. For duplicate cleanup, see [how Library restores notes and links](#recover-a-duplicate-cleanup). |
| Add picker | Use **Undo** on that save’s receipt when offered. A picker can stay open for several saves. Each receipt covers its own save and can be absent from **Recent changes**. |
| **Note templates** applied to existing files | Use **Undo 1 change** or **Undo** followed by the change count on the results screen before **Done**. This applies to updated files in that batch. It leaves the default for future notes alone. |
| Typing in Obsidian’s Markdown editor | Use Obsidian’s editor Undo. This includes corrections you type after choosing **Open note** in Checkup. |

Reloading or disabling Library clears the list. After a restart, **No changes yet** can appear even when the notes still contain all the changes. **View title history** opens activity recorded in the notes when indexing is ready. It doesn’t restore earlier file versions.

![Empty Recent changes list and the View title history shortcut](../images/undo-empty.png)

## Why did Undo stop?

| Message or state | What to check |
| --- | --- |
| **Nothing to undo** | No recorded action remains that the command can select. Check the original picker or results screen if still open. |
| **Changed since** or **can’t undo, the note changed** | Library couldn’t safely reverse this entry. Its button disappears and **Undo last change** skips it. Compare the current note with the change named on the row. |
| **Undo interrupted** or **could not verify Undo** | Open each named file. Some changes may already be reversed. If **Undo** remains available, use that same action to retry the outstanding restores. |
| **a note has that name** | Compare the file occupying the original path with the copy in Trash before restoring anything. A replacement file can block recovery even if it has the same name. |

A newer edit, a moved file, a changed collection or a conflicting identifier can prevent restoration. Turning off **Wishlist for books and games** still allows Undo to restore a previous Wishlist status. **Changed since** can appear after an unsuccessful Undo attempt even if you haven’t edited the note yourself. If several edits touch the same note, undo the newest one first. A disabled button can mean a restore is already running. Wait for its result before taking another action.

## Recover a duplicate cleanup

After [removing duplicates in Checkup](checkup.md#keep-a-copy-and-redirect-links), choose **Undo** on the notice or open **Recent changes** and look for the retained title and the number of notes moved to Trash. One action covers the group. Library checks the original paths and the links it edited, then tries to recreate the removed notes and restore the previous links. Leave those paths free while using Undo. A replacement file, a changed linking note or a different Book claiming the same identifier can block the restore.

If Library reports **Couldn’t restore all changes**, **Some links may have changed** or an unconfirmed move to Trash, pause before trying again.

1. Keep the message and any paths it names. Check the retained note and each original location in Obsidian’s file explorer.
2. Look for missing copies in Trash or a backup. Preserve any newer file at the same path before recovering a missing copy.
3. Check each file listed under **Update links in**. Verify the destination of links, embeds and property links against the notes that now exist.
4. Reopen Checkup after Obsidian has updated its links. If you restored a copy manually, compare it again before removing anything.

## Keep an unsaved draft

When **Discard changes?** appears, **Keep editing** returns to your draft. **Discard changes** closes it without saving. Discarded text has no Recent changes entry.

![Character Limit Quick note after an unconfirmed save, with Copy draft and Discard draft](../images/undo-draft.png)

If Quick note reports **Couldn't confirm the save** or a TV review says **This draft may be the only copy**, keep the sheet open.

1. Choose **Copy draft**. Paste the clipboard contents somewhere safe and check the text. If you see **Draft selected**, copy the selection manually.
2. For a TV review, use **Retry recovery** if offered while the sheet is still open. This tries to restore changes from the interrupted transfer. It doesn’t submit the draft again.
3. Choose **Close** after a successful copy. If you copied manually, **Discard draft** releases the guarded text and closes the sheet.
4. Reopen the note. For an episode review, inspect both the episode and its guide. Compare the saved text with your copy before adding anything missing.

## A save only partly succeeded

- **Saved 1 item** or a larger count followed by an error means some of the batch succeeded. Check the destination and add only missing titles. **Retry** repeats an eligible failed request when no files or partial writes were reported. **Retry Undo** repeats a failed reversal.
- **Retry recovery** after Movie Add attempts to restore the earlier state. Look for **Restored Movie Add changes** and check the destination before adding again.
- In template results, check **Uncertain** and **Not restored** first. **Updated** and **Undone** count confirmed changes. **Skipped · Already matches** needed no edit. **Stop after this note** lets the current note finish and leaves earlier updates in place. Copy the paths and reasons before choosing **Done**. Results can’t reopen the comparison. Undo is available once for confirmed updates and stops if a restoration can’t be verified. Check affected notes in Source mode against your saved copies or backup before retrying.
- For a partial Checkup restore, [check the copies and links](#recover-a-duplicate-cleanup).

See [Checkup duplicate protections](checkup.md#duplicates), [title history](../library/history.md) and [applying templates](../customize/templates.md).
