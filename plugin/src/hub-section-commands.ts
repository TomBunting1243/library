import {editorHubHeadings} from './hub-editor-headings';
import {MarkdownView, type App, type Plugin} from 'obsidian';
import {HUB_SECTIONS, hubSectionCommandId, hubSectionForCommand, optionalHubSection, type HubSection} from './hub-sections';
import {openLibrary} from './library-nav';
import {reportError} from './error-report';

export const openHubSection = (app: App, section: HubSection, active?: () => boolean): Promise<void> =>
    openLibrary(app, section.path, section, active);
/** Public API uses the same resolver as the plain Obsidian commands; other ids retain their existing dispatcher. */
export function runHubSectionCommand(app: App, id: string, active?: () => boolean): Promise<void> | null {
    const section = hubSectionForCommand(id);
    return section ? openHubSection(app, section, active) : null;
}
/** Only palette registrations follow the setting. Each enable owns a fresh lifetime. */
export function registerHubSectionCommands(plugin: Plugin, app: App): (enabled: boolean) => void {
    let disposed = false;
    let generation = 0;
    let enabled = false;
    const setEnabled = (next: boolean) => {
        if (disposed || next === enabled) return;
        enabled = next;
        const token = ++generation;
        if (enabled) addSectionCommands(plugin, app, () => token === generation);
        else for (const section of HUB_SECTIONS) plugin.removeCommand(hubSectionCommandId(section));
    };
    plugin.register(() => {
        setEnabled(false);
        disposed = true;
    });
    return setEnabled;
}

function addSectionCommands(plugin: Plugin, app: App, active: () => boolean): void {
    // Obsidian checks several commands in one palette pass. Scan an unsaved buffer only once.
    let outline: {source: string; headings: ReturnType<typeof editorHubHeadings>} | undefined;
    for (const section of HUB_SECTIONS) {
        const run = () => {
            if (active()) void openHubSection(app, section, active).catch(error => reportError('runtime', error));
        };
        plugin.addCommand({
            id: hubSectionCommandId(section), name: section.name, icon: section.key === 'lenses' ? 'search' : 'list-tree',
            ...(optionalHubSection(section) ? {checkCallback: (checking: boolean) => {
                if (!active()) return false;
                if (!checking) {run(); return true;}
                const file = app.vault.getFileByPath(section.path);
                if (!file) return false;
                const matches = (headings: readonly {level: number; heading: string}[]) => {
                    const target = (item: {level: number; heading: string}) => item.level === 2 && item.heading === section.heading;
                    return section.key === 'wishlist' ? headings.filter(target).length === 1 : headings.some(target);
                };
                const view = app.workspace.getActiveViewOfType(MarkdownView);
                if (view?.file === file && view.getMode() === 'source') {
                    const source = view.editor.getValue();
                    if (outline?.source !== source) {
                        outline = {source, headings: editorHubHeadings(source)};
                        queueMicrotask(() => {outline = undefined;});
                    }
                    return matches(outline.headings);
                }
                // A cold cache is unknown. Actual execution always rechecks the destination.
                const headings = app.metadataCache.getFileCache(file)?.headings;
                return headings?.length ? matches(headings) : section.key !== 'wishlist';
            }} : {callback: run}),
        });
    }
}
