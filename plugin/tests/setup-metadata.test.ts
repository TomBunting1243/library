import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {createMockApp, installObsidianDom, SecretComponent, Setting} from "./obsidian-mock";
import {openSetupMetadata} from "../src/setup-metadata";
import type {Medium} from "../src/media-lens-schemas";
import {linkedSecret} from "../src/keys";

vi.mock("obsidian", async original => {
    const base = await original<object>();
    class Modal {
        modalEl = document.createElement("div");
        titleEl = this.modalEl.createEl("h2");
        contentEl = this.modalEl.createDiv("modal-content");
        constructor() { this.modalEl.createEl("button", {text: "×"}).onclick = () => this.close(); }
        open() { document.body.append(this.modalEl); }
        close() { this.modalEl.remove(); this.onClose(); }
        onClose() {}
        setTitle(text: string) { this.titleEl.textContent = text; }
    }
    return {...base, Modal};
});
beforeEach(() => { installObsidianDom(); });
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });
const button = (label: string) => [...document.querySelectorAll("button")].find(el => el.textContent === label)!;

function setup(saved = false, assigned?: readonly Medium[]) {
    const {raw, app} = createMockApp();
    const links = new Map<string,string>();
    const save = vi.fn((key: string, value: string) => links.set(key, value));
    const setSecret = vi.fn();
    Object.assign(raw, {
        loadLocalStorage: (id: string) => links.get(id), saveLocalStorage: save,
        secretStorage: {getSecret: (id: string) => id === "saved-id" ? "fixture-value" : null, setSecret},
    });
    const controls: SecretComponent[] = [];
    const init = SecretComponent.prototype.setValue;
    vi.spyOn(SecretComponent.prototype, "setValue").mockImplementation(function(this: SecretComponent, id) {
        if (!this.containerEl.firstChild) {
            this.containerEl.createEl("button", {text: "Link…"});
            controls.push(this);
        }
        return init.call(this, id);
    });
    const rows = vi.spyOn(Setting.prototype, "setName");
    const done = vi.fn();
    let active = true;
    const dispose = openSetupMetadata(document.body, {app}, () => active, saved, done, assigned);
    return {app, controls, done, save, setSecret, rows, dispose, deactivate: () => { active = false; }};
}

it.each([[true,"Continue","pages"], [false,"Done","close"], [true,"Back","back"], [true,"×","close"]] as const)(
    "allows empty setup saved=%s through %s", (saved, label, action) => {
        const {save, done, dispose} = setup(saved);
        expect(document.body.textContent?.includes("Folders saved.")).toBe(saved);
        expect(document.querySelector("dialog,input,textarea")).toBeNull();
        button(label).click();
        dispose();
        expect(done.mock.calls).toEqual([[action]]);
        expect(save).not.toHaveBeenCalled();
        expect(document.body.children).toHaveLength(0);
    });

it("keeps the guide local and restores focus, scroll and native controls", () => {
    const {controls, done, save} = setup();
    const help = button("How to get API keys");
    const content = document.querySelector<HTMLElement>(".modal-content")!;
    content.scrollTop = 61;
    expect(document.links.length).toBe(0);
    expect(document.body.textContent).not.toContain("OMDb");
    help.click();
    expect([...document.links].map(a => a.href)).toEqual([
        "https://www.themoviedb.org/settings/api", "https://dev.twitch.tv/console/apps", "https://developers.google.com/books/docs/v1/using",
    ]);
    expect(content.textContent).toContain("v3 API Key");
    expect(content.textContent).toContain("Library sends it to TMDB with movie and TV requests.");
    expect(content.textContent).toContain("Library sends both to Twitch for an access token. IGDB receives the token and Client ID with game requests.");
    expect(content.textContent).toContain("Linking checks that Obsidian has a value.");
    expect(content.textContent).toContain("Twitch Client ID goes in Secret");
    expect(button("Done").hidden).toBe(true);
    controls[0].change?.("saved-id");
    expect(save).not.toHaveBeenCalled();
    button("Back").click();
    expect(done).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(help);
    expect(content.scrollTop).toBe(61);
    expect(controls).toHaveLength(4);
});

it("confirms only secret IDs, handles refusals and ignores stale pickers", () => {
    const {app, rows, controls, setSecret, done, save, dispose, deactivate} = setup();
    expect(rows.mock.calls.flat()).toEqual(["TMDB API key","IGDB client ID","IGDB client secret","Google Books API key","Where keys are kept"]);
    const storage = (rows.mock.contexts.at(-1) as Setting).desc;
    expect(storage).toContain("Library saves only the secret ID on this device. Links take effect immediately.");
    expect(storage).toContain("Unlink stops Library from using the key here and leaves it in Obsidian.");
    expect(document.body.textContent).toContain("You can link keys later in Settings → Library.");
    expect(button("Link…").getAttribute("aria-label")).toBe("Link TMDB API key");
    const unlink = button("Unlink");
    expect(unlink.hidden).toBe(true);
    unlink.click();
    expect(save).not.toHaveBeenCalled();
    controls[0].change?.("saved-id");
    expect(linkedSecret(app, "jack-library-tmdb")).toBe("saved-id");
    controls[0].change?.("absent");
    expect(controls[0].value).toBe("saved-id");
    expect(document.body.innerHTML).not.toContain("fixture-value");
    unlink.click();
    expect(linkedSecret(app, "jack-library-tmdb")).toBe("");
    expect(document.activeElement).toBe(button("Link…"));
    deactivate();
    controls[0].change?.("saved-id");
    dispose();
    controls[0].change?.("saved-id");
    expect(save.mock.calls.map(call => call[1])).toEqual(["saved-id","!unlinked"]);
    expect(setSecret).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    expect(document.body.children).toHaveLength(0);
});

it.each([
    [["book"], ["Google Books API key"]],
    [["movie"], ["TMDB API key"]],
    [["tv", "book"], ["TMDB API key", "Google Books API key"]],
    [["game"], ["IGDB client ID", "IGDB client secret"]],
    [["tv", "movie", "game", "book"], ["TMDB API key", "IGDB client ID", "IGDB client secret", "Google Books API key"]],
] as const)("offers only the credentials used by %j during guided setup", (assigned, expected) => {
    const {rows, controls, save, done} = setup(true, assigned);
    expect(rows.mock.calls.flat()).toEqual([...expected, "Where keys are kept"]);
    expect(controls).toHaveLength(expected.length);
    expect(document.body.textContent?.includes("For daily episode checks, turn on Check for new TV episodes in Settings → Library → Metadata services.")).toBe(assigned.some(medium => medium === "tv"));
    button("How to get API keys").click();
    expect(document.links.length).toBe(3);
    button("Back").click();
    button("Continue").click();
    expect(done.mock.calls).toEqual([["pages"]]);
    expect(save).not.toHaveBeenCalled();
});
