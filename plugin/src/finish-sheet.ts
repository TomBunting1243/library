import {ButtonComponent, SettingGroup, setIcon, type Modal, type Setting, type TextComponent} from 'obsidian';
import type {FinishSheet} from './movie-log-sheet';










export type FinishRowType = 'date' | 'number' | 'text' | 'dropdown' | 'toggle' | 'area';
export type FinishRow = {
    key: string; name: string; type?: FinishRowType; value?: string | number | boolean | null; options?: ReadonlyArray<readonly [string, string]>;
    placeholder?: string; min?: number | string; max?: number | string; step?: number | string; rows?: number;
    desc?: string; cls?: string; hidden?: boolean; release?: unknown;
    /** The new value (string, or boolean for a toggle) and the row's Setting. */
    onChange?: (value: never, setting: Setting) => void;
};
export type FinishSpec = {
    heading?: string; title?: string; year?: string; meta?: string; image?: string; icon?: string; wide?: boolean;
    /** Use each static Setting name for its own interactive control. Sheets that rename fields own their labels. */
    labelFields?: boolean;
    groups?: FinishRow[][]; review?: FinishRow | FinishRow[]; primaryText: string; onPrimary?: () => void;
};
export type FinishApi = {quickDates?: (setting: Setting, text: TextComponent, release?: unknown) => unknown};
export interface FinishScreen {
    root: HTMLElement; settings: Record<string, Setting>; meta: HTMLElement; error: HTMLElement;
    setError(text?: string | null): void; setPrimary(text: string, enabled?: boolean): void; show(key: string, visible: boolean): void; destroy(): void;
}

export function finishModal(owner: Modal, api: FinishApi, spec: FinishSpec): FinishScreen {
    const root = owner.contentEl;
    root.empty(); root.addClass('library-finish');
    owner.modalEl.addClass('library-tv-native', 'library-finish-modal');
    owner.setTitle(spec.heading ?? '');
    if (!spec.heading) owner.modalEl.addClass('library-finish-untitled');
    const item = root.createDiv({cls: 'library-finish-item' + (spec.wide ? ' is-episode' : '')}), art = item.createDiv({cls: 'library-finish-art'});
    if (spec.image) art.createEl('img', {attr: {src: spec.image, alt: ''}});
    else {art.addClass('is-empty'); setIcon(art, spec.icon ?? 'film');}
    const identity = item.createDiv({cls: 'library-finish-identity'});
    const title = identity.createEl('h3', {text: String(spec.title ?? '').replace(/\s*\((?:19|20)\d{2}\)\s*$/u, '')});
    if (spec.year) title.createSpan({cls: 'library-finish-year', text: ' ' + spec.year});
    const meta = identity.createDiv({cls: 'library-finish-meta', text: spec.meta ?? ''});
    const settings: Record<string, Setting> = {};
    const group = (rows: FinishRow[], cls?: string): void => {
        const host = root.createDiv({cls: 'library-finish-group' + (cls ? ' ' + cls : '')});
        const make = new SettingGroup(host);
        for (const row of rows) {
            const changed = (value: string | boolean, setting: Setting) => row.onChange?.(value as never, setting);
            const label = (field: HTMLElement) => {if (spec.labelFields) field.setAttribute('aria-label', row.name);};
            const build = (setting: Setting) => {
                settings[row.key] = setting;
                setting.setName(row.name);
                if (row.desc) setting.setDesc(row.desc);
                if (row.cls) setting.setClass(row.cls);
                if (row.type === 'dropdown') setting.addDropdown(d => {
                    for (const [v, l] of row.options ?? []) d.addOption(v, l);
                    d.setValue((row.value ?? '') as string).onChange(v => changed(v, setting));
                    label(d.selectEl);
                });
                else if (row.type === 'toggle') setting.addToggle(t => {
                    t.setValue(Boolean(row.value)).onChange(v => changed(v, setting));
                    label(t.toggleEl);
                });
                else if (row.type === 'area') setting.addTextArea(a => {
                    a.inputEl.rows = row.rows ?? 4;
                    if (row.placeholder && row.placeholder !== row.name) a.setPlaceholder(row.placeholder);
                    a.setValue((row.value ?? '') as string).onChange(v => changed(v, setting));
                    a.inputEl.setAttribute('aria-label', row.name);
                });
                else setting.addText(t => {
                    t.inputEl.type = row.type ?? 'text';
                    for (const k of ['min', 'max', 'step'] as const) if (row[k] !== undefined) t.inputEl.setAttribute(k, String(row[k]));
                    if (row.placeholder) t.setPlaceholder(row.placeholder);
                    t.setValue(row.value == null ? '' : String(row.value)).onChange(v => changed(v, setting));
                    if (row.type === 'number') t.inputEl.inputMode = 'decimal';
                    if (row.type === 'date' && api.quickDates) api.quickDates(setting, t, row.release);
                    label(t.inputEl);
                });
                if (row.hidden) setting.settingEl.hide();
            };
            make.addSetting(build);
        }
    };
    for (const rows of spec.groups ?? []) group(rows);
    if (spec.review) group(([] as FinishRow[]).concat(spec.review).map(row => ({...row, type: 'area', cls: 'library-tv-review'})), 'is-review');
    const error = root.createDiv({cls: 'library-finish-error', attr: {role: 'status'}});
    const actions = root.createDiv({cls: 'modal-button-container library-finish-actions'});
    const primary = new ButtonComponent(actions).setButtonText(spec.primaryText).setCta().onClick(() => spec.onPrimary?.());
    return {
        root, settings, meta, error,
        setError(text) {error.setText(text ?? '');},
        setPrimary(text, enabled = true) {if (text) primary.setButtonText(text); primary.setDisabled(!enabled);},
        show(key, visible) {settings[key]?.settingEl.toggle(visible);},
        destroy() {root.empty();},
    };
}

/** The sheets take the finish sheet as a dependency (their tests pass a fake); this is the real one. They pass a
    FinishApi and a FinishSpec, and their narrower Screen type reads each row's controls as the value components the rows
    above hold. */
export const finishSheet: FinishSheet = {finishModal: finishModal as unknown as FinishSheet['finishModal']};
