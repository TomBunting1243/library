import type LibraryPlugin from './main';
import {SettingsEdit} from './settings-edit';

export type SetupPreferenceHost = Pick<LibraryPlugin, 'settings' | 'runtimeReady' | 'playlistActivity' | 'saveSettings' | 'onExternalSettingsChange'>;

function available(host: Partial<SetupPreferenceHost>): host is SetupPreferenceHost {
    return host.runtimeReady === true && typeof host.settings?.markdownOnlyNewNotes === 'boolean'
        && typeof host.playlistActivity === 'function' && typeof host.saveSettings === 'function'
        && typeof host.onExternalSettingsChange === 'function';
}

/** The first-enable panel owns one switch. Displaying or dismissing it has no
 * persistence side effects. The ordinary settings queue owns disk readback. */
export function setupPreference(host: Partial<SetupPreferenceHost>) {
    if (!available(host)) return;
    const plugin = host, current = plugin.playlistActivity();
    if (!current()) return;
    let model = plugin.settings, value = model.markdownOnlyNewNotes, saving = false;
    const changed = () => new Error('Library could not confirm the Markdown preference. Check Settings.');
    return {
        get value() { return value; },
        async save(next: boolean): Promise<void> {
            if (typeof next !== 'boolean' || saving || !current() || !plugin.runtimeReady
                || plugin.settings !== model || model.markdownOnlyNewNotes !== value) throw changed();
            if (next === value) return;
            saving = true;
            const edit = new SettingsEdit(settings => { settings.markdownOnlyNewNotes = next; });
            try {
                await edit.save(plugin);
                if (!current() || !plugin.runtimeReady || !edit.confirmed || plugin.settings !== model
                    || model.markdownOnlyNewNotes !== next) throw changed();
                value = next;
            } catch {
                // An acknowledgement can be lost after publication. Never roll
                // back on disk or report that such a write definitely failed.
                if (current() && plugin.runtimeReady && plugin.settings === model) {
                    try {
                        await plugin.onExternalSettingsChange();
                        if (current()) {
                            model = plugin.settings;
                            value = model.markdownOnlyNewNotes;
                        }
                    } catch { /* Keep the last confirmed display value. */ }
                }
                throw changed();
            } finally {
                saving = false;
            }
        }
    };
}
