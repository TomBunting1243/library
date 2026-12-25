import type LibraryPlugin from './main';
import {SettingsEdit} from './settings-edit';
import type {LibrarySettings} from './settings';

export type SetupPreferenceHost = Pick<LibraryPlugin, 'settings' | 'runtimeReady' | 'playlistActivity' | 'saveSettings' | 'onExternalSettingsChange'>;
const choiceKeys = ['markdownOnlyNewNotes', 'downloadNewPosters'] as const;
export type SetupChoices = Pick<LibrarySettings, typeof choiceKeys[number]>;
const snapshot = (model: LibrarySettings): SetupChoices => ({
    markdownOnlyNewNotes: model.markdownOnlyNewNotes,
    downloadNewPosters: model.downloadNewPosters,
});

function available(host: Partial<SetupPreferenceHost>): host is SetupPreferenceHost {
    return host.runtimeReady === true && choiceKeys.every(key => typeof host.settings?.[key] === 'boolean')
        && typeof host.playlistActivity === 'function' && typeof host.saveSettings === 'function'
        && typeof host.onExternalSettingsChange === 'function';
}

/** Draft choices stay in setup until folders are confirmed. One settings edit
 * saves the changed choices together; opening or dismissing never writes. */
export function setupPreference(host: Partial<SetupPreferenceHost>) {
    if (!available(host)) return;
    const plugin = host, current = plugin.playlistActivity();
    if (!current()) return;
    let model = plugin.settings, values = snapshot(model), saving = false;
    const changed = () => new Error('Library could not confirm setup choices. Check Settings.');
    return {
        get values(): Readonly<SetupChoices> { return {...values}; },
        async save(draft: Partial<SetupChoices>): Promise<void> {
            if (saving || !current() || !plugin.runtimeReady || plugin.settings !== model) throw changed();
            const keys = choiceKeys.filter(key => Object.hasOwn(draft, key));
            if (keys.some(key => typeof draft[key] !== 'boolean' || model[key] !== values[key])) throw changed();
            const patch = {...draft};
            if (keys.every(key => patch[key] === values[key])) return;
            saving = true;
            const edit = new SettingsEdit(settings => { for (const key of keys) settings[key] = patch[key]!; });
            try {
                await edit.save(plugin);
                if (!current() || !plugin.runtimeReady || !edit.confirmed || plugin.settings !== model
                    || keys.some(key => model[key] !== patch[key])) throw changed();
                values = snapshot(model);
            } catch {
                // An acknowledgement can be lost after publication. Never roll
                // back on disk or report that such a write definitely failed.
                if (current() && plugin.runtimeReady && plugin.settings === model) {
                    try {
                        await plugin.onExternalSettingsChange();
                        if (current()) {
                            model = plugin.settings;
                            values = snapshot(model);
                        }
                    } catch { /* Keep the last confirmed display values. */ }
                }
                throw changed();
            } finally {
                saving = false;
            }
        }
    };
}
