import type {App} from 'obsidian';
import {connectFolioAppearance, type FolioAppearance, type FolioAppearanceConnection, type FolioAppearanceParticipant} from './folio-appearance';

type AppearanceApp = Partial<Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>>;

export interface FolioAppearancePreference extends Omit<FolioAppearanceConnection, 'set'> {
    readonly unsaved: FolioAppearance | undefined;
    choose(value: FolioAppearance): {persisted: boolean};
}

const key = 'folio.appearance.v1';

function isAppearance(value: unknown): value is FolioAppearance {
    return value === 'apple' || value === 'obsidian';
}

function proposal(app: AppearanceApp): FolioAppearance | undefined {
    try {
        const value: unknown = app.loadLocalStorage?.(key);
        if (isAppearance(value)) return value;
    } catch {
        // Unavailable device storage supplies no preference.
    }
    return undefined;
}

function persist(app: AppearanceApp, value: FolioAppearance): boolean {
    try {
        if (!app.saveLocalStorage) return false;
        app.saveLocalStorage(key, value);
        return app.loadLocalStorage?.(key) === value;
    } catch {
        return false;
    }
}

export function connectFolioAppearancePreference(app: AppearanceApp, participant: FolioAppearanceParticipant): FolioAppearancePreference {
    const binding = connectFolioAppearance(app, participant, proposal(app));
    let disposed = false;
    let unsaved: FolioAppearance | undefined;
    // The preference outlives a Settings redraw. A later choice on the same
    // device replaces a failed one even when the panel is closed.
    binding.subscribe(value => {if (value !== unsaved) unsaved = undefined;});
    return {
        get unsaved() {return unsaved;},
        current: () => binding.current(),
        bind: element => binding.bind(element),
        subscribe: listener => binding.subscribe(listener),
        choose(value) {
            if (!isAppearance(value)) throw new TypeError('Unknown Folio appearance');
            if (disposed) return {persisted: false};

            // Save before notifying observers. A reentrant choice then writes after this one.
            const persisted = persist(app, value);
            unsaved = persisted ? undefined : value;
            binding.set(value);
            return {persisted};
        },
        dispose() {
            disposed = true;
            unsaved = undefined;
            binding.dispose();
        },
    };
}
