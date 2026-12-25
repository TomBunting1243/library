import {type App, SecretComponent, SettingGroup} from "obsidian";
import {explicitLink, linkSecret, type SecretId} from "./keys";
import type {Medium} from "./media-lens-schemas";
import {METADATA_CREDENTIALS} from "./settings";

const serviceDescriptions: Partial<Record<SecretId, string>> = {
    "jack-library-google-books": "Books · Google Books first when linked; Open Library if it is temporarily unavailable",
    "jack-library-tmdb": "Movies and TV · v3 API key",
    "jack-library-igdb-client-id": "Games · Twitch app",
    "jack-library-igdb-client-secret": "Games · Same Twitch app",
};

const guidedMedia: Partial<Record<SecretId, readonly Medium[]>> = {
    "jack-library-google-books": ["book"],
    "jack-library-tmdb": ["movie", "tv"],
    "jack-library-igdb-client-id": ["game"],
    "jack-library-igdb-client-secret": ["game"],
};

type SettingsRows = {
    afterTmdb: (group: SettingGroup) => void;
    afterServices: (group: SettingGroup) => void;
};

function availableStore(app: App) {
    try {
        const store = app.secretStorage;
        if (typeof store?.getSecret === "function" && typeof store.setSecret === "function" && typeof SecretComponent === "function") {
            return store;
        }
    } catch { /* Key controls may be unavailable even when other services work. */ }
    return undefined;
}

export function metadataServices(parent: HTMLElement, app: App, current: () => boolean,
    setup?: {assigned?: readonly Medium[]}, settings?: SettingsRows) {
    const group = new SettingGroup(parent);
    if (!setup) group.setHeading("Metadata services");
    const store = availableStore(app);
    if (!store) {
        group.addSetting(setting => {
            setting.setName("Where keys are kept").setDesc("Obsidian can’t open its key controls. Update Obsidian to enter keys.");
        });
        if (setup) return;
        settings?.afterTmdb(group);
        addKeylessServices(group, settings);
        return;
    }
    // The public SecretStorage interface doesn't guarantee a capability probe.
    // Use one snapshot for the explanation and every row in this render.
    let encrypted: boolean | undefined;
    try {
        encrypted = (store as typeof store & {isEncryptionAvailable?: () => boolean}).isEncryptionAvailable?.();
    } catch {
        // Obsidian can still manage secrets without reporting its backing store.
    }
    const status = encrypted === true ? 'in keychain' : encrypted === false ? 'in memory only' : 'set';
    const explainStorage = () => group.addSetting((setting) => {
        const storage = encrypted === true
            ? "Obsidian keeps keys in the encrypted keychain."
            : encrypted === false
                ? "Encryption is unavailable. Obsidian keeps keys in memory only."
                : "Obsidian manages your keys.";
        setting.setName("Where keys are kept").setDesc(storage + " Library saves only the secret ID on this device. Links take effect immediately. Unlink stops Library from using the key here and leaves it in Obsidian.");
    });
    if (!setup) explainStorage();
    for (const secret of METADATA_CREDENTIALS) {
        if (setup?.assigned && !setup.assigned.some(medium => guidedMedia[secret.id]?.includes(medium))) continue;
        group.addSetting((setting) => {
            setting.setName(secret.label);
            setting.descEl?.setAttribute("aria-live", "polite");
            const service = serviceDescriptions[secret.id] ?? secret.service;
            const describe = (message: string) => setting.setDesc(service + " · " + message);
            const failed = () => describe("Couldn’t check the key. Reopen Settings → Library to check the link.");
            try {
                let link = explicitLink(app, secret.id);
                setting.addComponent(el => {
                    el.addClass("library-key-controls");
                    const picker = el.createDiv("library-key-picker");
                    const control = new SecretComponent(app, picker).setValue(link ?? (secret.id === "jack-library-google-books" ? "" : secret.id));
                    const unlink = el.createEl("button", {cls: "library-key-unlink", text: "Unlink", type: "button",
                        attr: {"aria-label": "Unlink " + secret.label}});
                    let restoring = false;
                    const active = () => !restoring && current()
                        && parent.contains(setting.settingEl);
                    const sync = (focus = false) => {
                        const button = picker.querySelector<HTMLElement>('button, [role="button"], [tabindex="0"]');
                        button?.setAttribute("aria-label", "Link " + secret.label);
                        if (focus) button?.focus({preventScroll: true});
                        const selected = link ?? (secret.id === "jack-library-google-books" ? "" : secret.id);
                        try {
                            const set = !!selected && !!store.getSecret(selected)?.trim();
                            unlink.hidden = !set && !link;
                            describe(set ? link == null ? "Using a saved key on this device" : status : "not set");
                        } catch { unlink.hidden = !link; failed(); }
                    };
                    const restore = (focus: boolean) => {
                        restoring = true;
                        try {
                            control.setValue(link ?? (secret.id === "jack-library-google-books" ? "" : secret.id));
                            sync(focus);
                        } finally { restoring = false; }
                    };
                    const change = (next: string, fromButton = false) => {
                        if (!active() || (fromButton && unlink.hidden)) return;
                        try {
                            linkSecret(app, secret.id, next);
                            link = next;
                            if (fromButton) restore(true);
                            else sync();
                        } catch {
                            try {
                                link = explicitLink(app, secret.id);
                                restore(fromButton && link === "");
                            } catch { /* No confirmed selection to restore. */ }
                            describe("Couldn’t confirm the change. Reopen Settings to check.");
                        }
                    };
                    sync();
                    unlink.onclick = () => change("", true);
                    return control.onChange(next => change(next ?? ""));
                });
            } catch { failed(); }
        });
        if (!setup && secret.id === "jack-library-tmdb") settings?.afterTmdb(group);
    }
    if (setup) { explainStorage(); return; }
    addKeylessServices(group, settings);
}

function addKeylessServices(group: SettingGroup, settings?: SettingsRows) {
    const providers = [
        {name: "Open Library", description: "Receives book searches and requests for details and covers. No key needed."},
        {name: "Wikipedia", description: "Library looks up articles by title on English Wikipedia and by ID on Wikidata. No key needed."},
    ];
    for (const {name, description} of providers) {
        group.addSetting(setting => { setting.setName(name).setDesc(description); });
    }
    settings?.afterServices(group);
}
