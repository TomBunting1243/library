import {type App, Modal} from "obsidian";
import type {Medium} from "./media-lens-schemas";
import type LibraryPlugin from "./main";
import {metadataServices} from "./metadata-services";

type Exit = "back" | "pages" | "close";
const title = "Metadata services";
const help = "How to get API keys";

function instruction(parent: HTMLElement, before: string, control: string, after: string) {
    const line = parent.createEl("p", {text: before});
    line.createEl("strong", {text: control});
    line.append(after);
}

function guide(parent: HTMLElement) {
    const section = (heading: string, label: string, href: string, instructions: string) => {
        parent.createEl("h3", {text: heading});
        parent.createEl("a", {text: label, attr: {href, target: "_blank", rel: "noopener noreferrer"}});
        parent.createEl("p", {text: instructions});
    };
    section("Movies and TV", "TMDB API settings", "https://www.themoviedb.org/settings/api",
        "Sign in and request a key if you need one. Copy the v3 API Key. Library sends it to TMDB with movie and TV requests. The API Read Access Token won’t work here.");
    section("Games", "Twitch Developer Console", "https://dev.twitch.tv/console/apps",
        "Verify your email and turn on two-factor authentication. Register a Confidential app with http://localhost as the OAuth redirect URL. In Manage, copy the Client ID and Client Secret for the same app. Library sends both to Twitch for an access token. IGDB receives the token and Client ID with game requests.");
    instruction(parent, "", "New Secret", " invalidates the previous secret. Update the secret on every device that uses it.");
    section("Books (optional)", "Google Books API setup", "https://developers.google.com/books/docs/v1/using",
        "Enable the Books API for your Google Cloud project and create an API key restricted to the Books API. Link it here to search Google Books first. Without a linked key, Library searches Open Library.");
    parent.createEl("h3", {text: "Link a secret in Obsidian"});
    const steps = parent.createEl("ol");
    for (const text of [
        "Choose Back, then Link… next to the key. Select a saved secret or choose Add secret.",
        "In ID, enter a unique name for this device, such as library-tmdb. Use lowercase letters, numbers and dashes.",
        "Paste the key in Secret, save it and select it if prompted. For IGDB, save two secrets with different IDs. The Twitch Client ID goes in Secret, just like the Client Secret.",
        "Linking checks that Obsidian has a value. Try a catalog search to check whether the service accepts your key.",
    ]) steps.createEl("li", {text});
}

export function openSetupMetadata(parent: HTMLElement, plugin: {app: App} & Partial<Pick<LibraryPlugin, "folioAppearance">>,
    active: () => boolean, afterSave: boolean, done: (action: Exit) => void, assigned?: readonly Medium[]): () => void {
    let alive = true, exit: Exit = "close";
    const current = () => alive && parent.isConnected && active();
    const modal = new Modal(plugin.app);
    modal.shouldRestoreSelection = false;
    modal.modalEl.addClass("library-setup-metadata");
    modal.setTitle(title);
    const release = plugin.folioAppearance?.bind(modal.modalEl);
    const content = modal.contentEl;
    const main = content.createDiv();
    if (afterSave) main.createDiv({cls: "metadata-saved", text: "Folders saved.", attr: {role: "status"}});
    instruction(main, "Choose ", "Link…", " to use a saved key or add one in Obsidian. Books use Open Library without a key, or Google Books first with your own linked key.");
    instruction(main, "You can link keys later in ", "Settings → Library", ".");
    if (!assigned || assigned.includes("tv")) instruction(main, "For daily episode checks, turn on ", "Check for new TV episodes", " in Settings → Library → Metadata services.");
    const instructions = main.createEl("button", {type: "button", cls: "metadata-help", text: help});
    const details = content.createDiv();
    details.hidden = true;
    metadataServices(main, plugin.app, () => current() && !main.hidden && main.isConnected, {
        assigned: afterSave ? assigned ?? ["movie", "tv", "game", "book"] : undefined,
    });
    const footer = modal.modalEl.createDiv("metadata-actions");
    const back = footer.createEl("button", {type: "button", text: "Back"});
    const next = footer.createEl("button", {type: "button", cls: "mod-cta", text: afterSave ? "Continue" : "Done"});
    let scroll = 0;
    instructions.onclick = () => {
        if (!current() || main.hidden) return;
        scroll = content.scrollTop;
        if (!details.childElementCount) guide(details);
        main.hidden = next.hidden = true;
        details.hidden = false;
        modal.setTitle(help);
        content.scrollTop = 0;
        back.focus({preventScroll: true});
    };
    back.onclick = () => {
        if (!current()) return;
        if (!details.hidden) {
            details.hidden = true;
            main.hidden = next.hidden = false;
            modal.setTitle(title);
            content.scrollTop = scroll;
            instructions.focus({preventScroll: true});
            return;
        }
        exit = "back";
        modal.close();
    };
    next.onclick = () => {
        if (!current() || next.hidden) return;
        exit = afterSave ? "pages" : "close";
        modal.close();
    };
    modal.onClose = () => {
        const notify = current();
        alive = false;
        release?.();
        if (notify) done(exit);
    };
    modal.open();
    return () => {
        if (!alive) return;
        alive = false;
        modal.close();
    };
}
