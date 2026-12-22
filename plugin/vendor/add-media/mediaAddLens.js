/*
 * mediaAddLens — one entry point for the parallel (preview) add sheets.
 * The sheet title is a menu that switches medium in place: Movies, TV,
 * Books, Games. Each medium keeps its own sources, filters and writer.
 *
 *   await tp.user.mediaAddLens(tp, { medium: "movie", targetStatus: "Queue" })
 */
const MEDIA = [
    { key: "movie", label: "Movies", icon: "film", script: "movieAddLens", title: "Add movie" },
    { key: "tv", label: "TV", icon: "tv", script: "tvAddLens", title: "Add TV" },
    { key: "book", label: "Books", icon: "book-open", script: "bookAddLens", title: "Add book" },
    { key: "game", label: "Games", icon: "gamepad-2", script: "gameAddLens", title: "Add game" }
];

async function mediaAddLens(tp, options = {}, folders, pinned) {
    const medium = MEDIA.find((entry) => entry.key === options.medium) || MEDIA[0];
    const target = pinned ?? folders?.select(medium.key);
    if (target?.setup) {
        target.setup();
        return null;
    }
    let sheet, switching = false;
    const available = owner => owner?.modalEl?.isConnected && !owner.modalEl.inert && !owner.containerEl?.inert
        && !owner.step && !owner.busy && target.active();
    const settle = () => new Promise(resolve => window.setTimeout(resolve, 60));
    const retry = () => {
        if (target.active()) new tp.obsidian.Notice("Library: check the current folders and reopen Add.");
    };
    // Obsidian 1.14 calls the close control .modal-header-button; older builds .modal-close-button.
    const closeOpenSheet = () => document.querySelectorAll(".modal.jp-modal").forEach((modal) => modal.querySelector(":scope > .modal-header-button, :scope > .modal-close-button")?.click());
    const change = async (next) => {
        if (!target) {
            closeOpenSheet();
            window.setTimeout(() => mediaAddLens(tp, next), 60);
            return;
        }
        if (switching || !available(sheet) || !MEDIA.some(entry => entry.key === next.medium)) return;
        try {
            if (!target.current()) return retry();
            const destination = folders.select(next.medium);
            if (Object.hasOwn(next, "pasted") && (!next.pasted || destination.setup)) return retry();
            switching = true;
            sheet.close();
            await settle();
            if (!target.current() || !destination.current()) return retry();
            // Keep the link out of the destination's own timer. Only the newly opened picker can consume it.
            const {pasted, ...request} = next;
            const opened = await mediaAddLens(tp, request, folders, destination);
            if (!pasted || !opened) return;
            const input = opened.picker.input;
            let interrupted = false;
            const cancel = () => { interrupted = true; };
            input.addEventListener("input", cancel);
            input.addEventListener("paste", cancel);
            await settle();
            input.removeEventListener("input", cancel);
            input.removeEventListener("paste", cancel);
            if (interrupted || !available(opened) || opened.picker.input !== input || input.value) return;
            if (!target.current() || !destination.current()) return retry();
            await folders.paste(opened, pasted);
        } catch { retry(); }
    };
    const titleMenu = MEDIA.map((entry) => ({
        label: entry.label,
        icon: entry.icon,
        current: entry.key === medium.key,
        onClick: () => {
            if (entry.key === medium.key) return;
            // Status names differ per medium; keep only the text.
            change({ medium: entry.key, initialSearch: options.initialSearch || "", compact: options.compact });
        }
    }));
    // A link for another medium (an IMDb TV link in the movie sheet) moves to that sheet.
    const switchMedium = (key, pasted) => change({ medium: key, pasted, compact: options.compact });
    sheet = await tp.user[medium.script](tp, { ...options, label: options.label || medium.title, titleMenu, switchMedium });
    return sheet;
}

module.exports = mediaAddLens;
