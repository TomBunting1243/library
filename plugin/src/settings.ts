import { App, PluginSettingTab, moment as obsidianMoment } from "obsidian";
import type momentFactory from "moment";
import type {SecretId} from "./keys";
import type LibraryPlugin from "./main";
import type {MediaFolderSelection} from "./media-folders";
import {chunkNow, loadChunk} from "./module-loader";
type SettingsChunk = typeof import("./chunks/settings-tab");

const moment = obsidianMoment as unknown as typeof momentFactory;

/* ------------------------------------------------------------ model */

export type PageKind = "movie" | "tv-show" | "tv-season" | "tv-episode" | "book" | "game" | "article" | "podcast" | "podcast-show" | "youtube-channel" | "podcast-episode" | "youtube-video" | "playlist";
export type Block = { id: string; on: boolean };

/** Every section a page can have. `widget` sections are interactive; the rest are your Markdown. */
export const BLOCKS: Record<string, { label: string; widget: boolean }> = {
    nav: { label: "Episode navigation", widget: true },
    hero: { label: "Hero", widget: true },
    "quick-note": { label: "Quick note", widget: false },
    notes: { label: "Notes", widget: false },
    review: { label: "Review", widget: false },
    "series-review": { label: "Series review", widget: false },
    "season-review": { label: "Season review", widget: false },
    seasons: { label: "Seasons", widget: true },
    episodes: { label: "Episodes", widget: true },
    playthroughs: { label: "Playthroughs", widget: false },
    "episodes-played": { label: "Episodes played", widget: true },
    transcript: { label: "Transcript", widget: false },
    members: { label: "Playlist members", widget: true },
    plex: { label: "Plex", widget: true },
    details: { label: "Details", widget: false },
    summary: { label: "Summary", widget: false },
    "box-office": { label: "Box office", widget: false },
    screenshots: { label: "Screenshots", widget: false },
    credits: { label: "Credits", widget: false },
    connections: { label: "Connections", widget: true },
    marginalia: { label: "Marginalia", widget: true },
    highlights: { label: "Highlights", widget: false },
    "full-document": { label: "Full document", widget: false },
    supporting: { label: "Supporting material and dossier", widget: false }
};

const order = (...ids: string[]): Block[] => ids.map((id) => ({ id, on: true }));
export const DEFAULT_LAYOUTS: Record<PageKind, Block[]> = {
    movie: order("hero", "quick-note", "notes", "review", "plex", "details", "connections", "box-office", "credits", "marginalia", "supporting"),
    "tv-show": order("hero", "quick-note", "series-review", "seasons", "plex", "connections", "credits", "marginalia", "supporting"),
    "tv-season": order("hero", "quick-note", "season-review", "episodes", "plex", "marginalia", "supporting"),
    "tv-episode": order("nav", "hero", "review", "plex", "summary", "credits", "marginalia"),
    book: order("hero", "quick-note", "notes", "details", "connections", "marginalia", "highlights", "supporting"),
    game: order("hero", "quick-note", "notes", "playthroughs", "review", "details", "screenshots", "connections", "credits", "marginalia", "supporting"),
    article: order("hero", "notes", "summary", "marginalia", "highlights", "full-document"),
    podcast: order("hero", "notes", "marginalia"),
    "podcast-show": order("hero", "quick-note", "review", "notes", "episodes-played", "marginalia"),
    "youtube-channel": order("hero", "quick-note", "review", "notes", "episodes-played", "marginalia"),
    "podcast-episode": order("hero", "quick-note", "review", "notes", "transcript", "marginalia"),
    "youtube-video": order("hero", "quick-note", "review", "notes", "transcript", "marginalia"),
    playlist: order("hero", "members", "marginalia")
};
export const KIND_LABELS: Record<PageKind, string> = { movie: "Movie", "tv-show": "Show", "tv-season": "Season", "tv-episode": "Episode", book: "Book", game: "Game", article: "Article", podcast: "Podcast", "podcast-show": "Podcast show", "youtube-channel": "YouTube channel", "podcast-episode": "Podcast episode", "youtube-video": "YouTube video", playlist: "Playlist" };

export interface LibrarySettings {
    documentTemplates?: import("./document-defaults").DocumentDefaults;
    mediaFolders?: MediaFolderSelection;
    layouts: Record<PageKind, Block[]>;
    cacheMinutes: { metadata: number; plex: number };
    checkTvEpisodes?: boolean;
    renderBlocks: boolean;
    plainMarkdown: boolean;
    markdownOnlyNewNotes: boolean;
    writeMarkdownGrade: boolean;
    wishlistEnabled: boolean;
    collectionSectionCommands: boolean;
    defaultFinishDate: import("./finish-date-default").FinishDateDefault;
    /** Only the opt-out needs a stored value. */
    showMediaTitles?: false;
    linkIcons?: true;
    headerLinks?: Record<string, boolean>;
    liveDecorations: { desktop: boolean; mobile: boolean };
    hoverCards: boolean;
    /** G8: draw the page header on real Library media notes (needs a registered production bridge). */
    productionHeader: boolean;
    /** Retained for readers that use the explicit-choice marker. */
    productionHeaderChosen?: boolean;


    hidden: Record<string, string[]>;
    /** The catch-up sheets' answers that aren't the note's to hold ("no ending", "date unknown"), by note path. Synced plugin
     *  data, so the queues follow him to the phone and no note carries a queue's bookkeeping. */
    sorted: Record<string, string[]>;
    moreLikeHidden: Record<string, string[]>;
    /** Confirmed Wikipedia article (or none), by note path. Article text remains device-local. */
    titleWikipedia: Record<string, string[]>;
    schemaVersion: 1;
}
export const DEFAULT_SETTINGS: LibrarySettings = {
    layouts: DEFAULT_LAYOUTS,
    cacheMinutes: { metadata: 1440, plex: 2 },
    checkTvEpisodes: false,
    renderBlocks: true,
    plainMarkdown: false,
    markdownOnlyNewNotes: false,
    writeMarkdownGrade: true,
    wishlistEnabled: false,
    collectionSectionCommands: false,
    defaultFinishDate: "today",
    liveDecorations: { desktop: true, mobile: false },
    hoverCards: true,
    productionHeader: true,
    hidden: {},
    sorted: {},
    moreLikeHidden: {},
    titleWikipedia: {},
    schemaVersion: 1
};

/** Credentials shown under Metadata services. */
export const METADATA_CREDENTIALS: Array<{ id: SecretId; label: string; service: string }> = [
    { id: "jack-library-tmdb", label: "TMDB API key", service: "Movies and TV metadata" },
    { id: "jack-library-igdb-client-id", label: "IGDB client ID", service: "Games metadata" },
    { id: "jack-library-igdb-client-secret", label: "IGDB client secret", service: "Games metadata" },
    { id: "jack-library-google-books", label: "Google Books API key", service: "Optional book searches" },
];

/* ------------------------------------------------------------ tab */

export class LibrarySettingTab extends PluginSettingTab {
    private panel: import("./settings-tab").SettingsPanel | null = null;

    constructor(app: App, private plugin: LibraryPlugin) {
        super(app, plugin);
    }

    private showing = false;

    private unavailable() {
        if (!this.showing) return;
        this.panel?.hide();
        this.panel = null;
        this.containerEl.setText(typeof DecompressionStream !== "function"
            ? "This version of Obsidian can’t load Library settings. Update Obsidian and try again."
            : "Library settings couldn’t load. Close and reopen Settings to try again.");
    }

    refresh() {
        if (!this.showing) return;
        try { this.panel?.refresh(); }
        catch { this.unavailable(); }
    }

    hide() {
        this.showing = false;
        this.panel?.hide();
    }

    // Load the tab only when Settings → Library is opened.
    display() {
        this.showing = true;
        const render = (chunk: SettingsChunk) => {
            if (this.showing) (this.panel ??= new chunk.SettingsPanel(this.app, this.plugin, this)).display();
        };
        try {
            const now = chunkNow<SettingsChunk>("settings-tab");
            if (now) { render(now); return; }
            this.containerEl.empty();
            void loadChunk<SettingsChunk>("settings-tab").then(render).catch(() => this.unavailable());
        } catch { this.unavailable(); }
    }
}

export function buildLine(version: string, installedAt?: string, build?: string): string {
    const when = installedAt ? moment(installedAt) : null;
    const line = build ? `${version} · build ${build.slice(0, 8)}` : version;
    return when?.isValid() ? `${line} · installed ${when.format(when.year() === moment().year() ? "D MMM, HH:mm" : "D MMM YYYY, HH:mm")}` : line;
}
