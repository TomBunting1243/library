import type {LibrarySettings} from './settings';

// saveSettings() is also used by writers that save the whole model. Associate a
// single edit with just the synchronous call that starts its save. No draft is
// left on the model for another caller or JSON serialization to pick up.
const requests = new WeakMap<LibrarySettings, SettingsEdit>();

export class SettingsEdit {
    confirmed = false;

    constructor(readonly apply: (settings: LibrarySettings) => void) {}

    static take(settings: LibrarySettings) {
        const request = requests.get(settings);
        requests.delete(settings);
        return request;
    }

    save(plugin: {settings: LibrarySettings; saveSettings(): Promise<void>}) {
        const settings = plugin.settings;
        requests.set(settings, this);
        try {
            return plugin.saveSettings();
        } finally {
            requests.delete(settings);
        }
    }

    // The storage queue can confirm before the caller receives its reply.
    // A delayed reply must never reapply an edit over a later choice.
    confirm(settings: LibrarySettings) {
        if (this.confirmed) return;
        this.confirmed = true;
        this.apply(settings);
    }
}
