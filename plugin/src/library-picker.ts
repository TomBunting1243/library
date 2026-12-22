import {pickerImageUrl} from './catalog-image';
import {appendCopyMenu, type CopySource} from './copy-list';
import {paintPosterSignals, paintRowGlyphs} from './poster-signals';
import {Menu, Notice, setIcon, type App} from 'obsidian';
import {describeToken, fold, parse, prepare, queryFragment, queryIssue, removeToken, run, serialize, suggest, toggleFlag, toggleValue, type FacetValue, type Lens, type LensDirection, type LensResult, type LensToken, type PreparedRow, type Schema} from './lens';
import type {FactValue, PickerItem} from './dashboard-media';
import type {SavedLenses} from './saved-lenses';
import {hiddenLabel, hiddenText} from './dashboard-ui';
import {longPress} from './tv-page-widgets';









const PREFS_KEY = 'jack.picker.v1';
const CHUNK = 60;
type View = 'list' | 'grid';
export interface PickerPrefs {sort?: string; direction?: string; group?: string; view?: View;}
export function readPrefs(id: string): PickerPrefs {
    try { return (JSON.parse(window.localStorage.getItem(PREFS_KEY) || '{}') as Record<string, PickerPrefs>)[id] || {}; } catch { return {}; }
}
export function writePrefs(id: string, value: PickerPrefs): void {
    try {
        const all = JSON.parse(window.localStorage.getItem(PREFS_KEY) || '{}') as Record<string, PickerPrefs>;
        all[id] = {...(all[id] || {}), ...value};
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(all));
    } catch { /* private mode: preferences are a nicety */ }
}

export interface PickerPreview {facts?: Array<[string, FactValue]>; overview?: string; people?: FactValue[]; links?: FactValue[];}
export interface PickerEmptyContext {lens: Lens; total: number; clear: () => void; clearSearch: () => void;}
export interface PickerEmpty {icon?: string; title: string; actions?: Array<{text: string; onClick: () => void}>;}
export interface PickerFooter {summary?(): string; primaryText?(): string; primaryEnabled?(): boolean; onPrimary?(): void;}
export interface PickerConfig<R extends object> {
    app: App; schema: Schema<R>; id: string; title: string;
    inline?: boolean; compact?: boolean; view?: View; multi?: boolean;
    facets?: string[]; flags?: string[]; lens?: Lens; rows: R[];
    placeholder?(lens: Lens): string;
    item(row: R): PickerItem;
    preview?: ((row: R) => Promise<PickerPreview | null>) | null;
    isSelected?(row: R): boolean; onPick?(row: R): void; onConfirm?(row: R): void; onLensChange?(lens: Lens): void;

    onContext?(row: R, at: {x: number; y: number}): void;
    saved?: SavedLenses;
    separateSaveAction?: boolean;
    countLabel?(shown: number, total: number): string;
    empty?(context: PickerEmptyContext): PickerEmpty;
    footer?: PickerFooter;
    /** Copy every title the lens matches, in its order. */
    copy?: {source(row: R): CopySource; what(count: number): string};
}
export interface PickerPlace {lens: Lens; query: string; view: View; offset: number;}
export interface PickerController<R> {
    place(row: R): PickerPlace | undefined;
    restore(row: R, place: PickerPlace): boolean;
    root: HTMLDivElement; input: HTMLInputElement;
    readonly lens: Lens; readonly items: R[]; readonly rows: R[];
    setRows(rows: R[]): void; refresh(): void; refreshFooter(): void;
    askName(title: string, initial: string, onDone: (name: string) => void): void;
    setLens(next: Partial<Lens>, options?: {focus?: boolean}): void;
    focus(): void; destroy(): void;
}
interface Suggestion {label: string; detail?: string; icon?: string; insert?: string; keepOpen?: boolean; replaceAll?: string;}
type FlatEntry<R> = {header: string; count: number} | {row: R; index: number};

/** Facets provide casing and suggestions. Their visible subset never decides which fields apply. */
export function liveLensOf<R>(state: {lens: Lens; allFacets?: Record<string, FacetValue[]>}, value: string, schema: Schema<R>): Lens {
    const typed = parse(value, schema);
    return {...state.lens, text: typed.text, tokens: [...state.lens.tokens, ...typed.tokens.map(canonicalOf(state.allFacets, schema))]};
}
/** Match the library's casing ("crime" → "Crime") so chips read right. */
export const canonicalOf = <R>(allFacets: Record<string, FacetValue[]> | undefined, schema: Schema<R>) => (token: LensToken): LensToken => {
    if (!token.values || !['enum', 'multi'].includes(schema.fields[token.key]?.type)) return token;
    const facets = allFacets?.[token.key] || [];
    return {...token, values: token.values.map(entry => facets.find(facet => fold(facet.value) === fold(entry))?.value ?? entry)};
};

export function mountPicker<R extends object>(parent: HTMLElement, config: PickerConfig<R>): PickerController<R> {
    const {schema, app} = config;
    const doc = parent.ownerDocument;
    const win = doc.defaultView ?? window;
    const prefs = readPrefs(config.id);
    // View is remembered per layout: posters on the desk, a list on the phone.
    const viewPrefId = `${config.id}${config.compact ? ':compact' : ''}`;
    const viewPref = readPrefs(viewPrefId).view;
    const initialLens: Lens = {
        text: config.lens?.text || '', tokens: [...(config.lens?.tokens || [])],
        sort: prefs.sort ?? config.lens?.sort ?? '',
        direction: (prefs.direction ?? config.lens?.direction ?? '') as LensDirection,
        group: prefs.group ?? config.lens?.group ?? '',
    };
    const state = {
        lens: initialLens,
        view: viewPref || config.view || 'list',
        rows: config.rows || [],
        prepared: null as PreparedRow<R>[] | null,
        result: null as LensResult<R> | null,
        allFacets: undefined as Record<string, FacetValue[]> | undefined,
        active: -1, rendered: 0, flat: [] as Array<FlatEntry<R>>,
        suggestions: [] as Suggestion[], suggestActive: 0, suggestionChosen: false, startersOpen: false,
    };
    if (!schema.sorts.some(sort => sort.key === state.lens.sort)) state.lens.sort = config.lens?.sort || '';
    if (state.lens.group && !schema.groups.some(group => group.key === state.lens.group)) state.lens.group = '';
    const icon = <T extends HTMLElement>(el: T, name: string): T => { el.empty(); setIcon(el, name); return el; };

    /* ---------------------------------------------- skeleton */
    const root = parent.createDiv({cls: `jp${config.compact ? ' is-compact' : ''}${config.inline ? ' is-inline' : ''}${config.multi === false ? ' is-single' : ''}`});
    let destroyed = false;
    const head = root.createDiv({cls: 'jp-head'});
    head.createEl('h2', {cls: 'jp-title', text: config.title});
    const countEl = head.createSpan({cls: 'jp-count', attr: {'aria-live': 'polite'}});

    const bar = root.createDiv({cls: 'jp-bar'});
    if (config.separateSaveAction) root.insertBefore(bar, head);
    const field = bar.createDiv({cls: 'jp-field'});
    icon(field.createSpan({cls: 'jp-glass'}), 'search');
    const tokensEl = config.separateSaveAction ? root.createDiv({cls: 'jp-search-filters'}) : field.createDiv({cls: 'library-picker-tokens'});
    const input = field.createEl('input', {cls: 'jp-input', attr: {type: 'text', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search'}});
    hiddenLabel(field, input, 'Search and filter');
    // Literal text can itself look like a filter after parsing a saved search.
    const editableText = (text: string) => serialize({text, tokens: []}, schema);
    input.value = editableText(state.lens.text);
    const suggestEl = field.createDiv({cls: 'jp-suggest', attr: {role: 'listbox'}});
    suggestEl.hidden = true;
    field.addEventListener('pointerdown', event => { if (event.target === field || event.target === tokensEl) { event.preventDefault(); input.focus(); } });

    const sortButton = bar.createEl('button', {cls: 'jp-tool', attr: {type: 'button'}});
    icon(sortButton, 'arrow-up-down');
    hiddenText(sortButton, config.copy ? 'Sort, group and copy' : 'Sort and group');
    const viewSeg = bar.createDiv({cls: 'jp-seg', attr: {role: 'group'}});
    hiddenLabel(viewSeg, viewSeg, 'View');
    const viewButtons = ([['list', 'list'], ['grid', 'layout-grid']] as Array<[View, string]>).map(([key, name]): [View, HTMLButtonElement] => {
        const button = viewSeg.createEl('button', {cls: 'is-icon', attr: {type: 'button', 'aria-pressed': String(state.view === key)}});
        icon(button, name);
        hiddenText(button, key === 'list' ? 'List' : 'Posters');
        button.addEventListener('click', () => {
            state.view = key;
            viewButtons.forEach(([k, b]) => b.setAttribute('aria-pressed', String(k === key)));
            writePrefs(viewPrefId, {view: key});
            renderResults();
        });
        return [key, button];
    });

    const facetsEl = root.createDiv({cls: 'jp-facets'});
    const main = root.createDiv({cls: 'jp-main'});
    const results = main.createDiv({cls: 'jp-results', attr: {tabindex: '-1'}});
    // Desktop preview panel beside the results.
    const aside = config.preview && !config.compact ? main.createDiv({cls: 'jp-aside', attr: {'aria-live': 'polite'}}) : null;
    if (aside) root.addClass('has-preview');
    const foot = root.createDiv({cls: 'jp-foot'});
    const summary = foot.createDiv({cls: 'jp-summary'});
    const actions = foot.createDiv({cls: 'jp-actions'});
    let primary: HTMLButtonElement | null = null;

    /* ---------------------------------------------- lens helpers */
    const liveLens = () => liveLensOf(state, input.value, schema);
    const canonical = (token: LensToken) => canonicalOf(state.allFacets, schema)(token);
    const commitTyped = () => {
        if (queryIssue(input.value, schema)) return;
        const parsed = parse(input.value, schema);
        if (!parsed.tokens.length) return;
        state.lens.tokens.push(...parsed.tokens.map(canonical));
        input.value = editableText(parsed.text);
    };
    const setLens = (next: Partial<Lens>, {focus = true} = {}) => {
        state.lens = {...state.lens, ...next, tokens: next.tokens ?? state.lens.tokens};
        if (next.text != null) input.value = editableText(next.text);
        update();
        if (focus && !config.compact) input.focus();
    };

    /* ---------------------------------------------- tokens */
    const renderTokens = () => {
        tokensEl.empty();
        state.lens.tokens.forEach((token, index) => {
            const chip = tokensEl.createSpan({cls: `jp-token${token.negate ? ' is-negated' : ''}`});
            const label = describeToken(token, schema);
            chip.createSpan({text: label});
            const remove = chip.createEl('button', {attr: {type: 'button'}});
            icon(remove, 'x');
            hiddenText(remove, `Remove ${label}`);
            remove.addEventListener('click', event => {
                event.stopPropagation();
                state.lens = removeToken(state.lens, index);
                update();
                // A pointer tap can leave focus in the input, so no focus event fires.
                if (config.separateSaveAction && doc.activeElement === input) renderSuggestions({starters: true});
                else input.focus();
            });
        });
    };

    /* ---------------------------------------------- suggestions */
    const currentFragment = () => queryFragment(input.value.slice(0, input.selectionStart ?? input.value.length));
    // The legacy window-scoped picker preferences can contain searches from another vault.
    // Never use them as a fallback or migration source.
    const recentKey = `jack-library.recent-searches.v1.${config.id}`;
    const recentSearches = (): string[] => {
        try {
            const stored: unknown = config.app.loadLocalStorage(recentKey);
            return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string').slice(0, 6) : [];
        } catch { return []; }
    };
    // An empty, focused field offers saved and recent searches and the filters themselves.
    const starterSuggestions = (): Suggestion[] => {
        const recents = recentSearches();
        const current = serialize(liveLens(), schema);
        const saved = config.saved?.list() || [];
        const out: Suggestion[] = saved.slice(0, config.separateSaveAction ? saved.length : 5).map(entry => ({label: entry.name, detail: 'Saved', icon: 'bookmark', replaceAll: entry.lens}));
        recents.filter(entry => entry && entry !== current && !saved.some(item => item.lens === entry)).slice(0, 3)
            .forEach(entry => out.push({label: entry, detail: 'Recent', icon: 'history', replaceAll: entry}));
        (config.facets || []).forEach(key => {
            const def = schema.fields[key];
            if (def && (state.allFacets?.[key] || []).length > 1) out.push({label: def.label, detail: `${key}:`, icon: 'list-filter', insert: `${key}:`, keepOpen: true});
        });
        Object.values(schema.fields).filter(def => def.type === 'number' && def.presets.length).forEach(def => {
            const preset = def.presets[0];
            out.push({label: preset.label, detail: preset.token, icon: 'sliders-horizontal', insert: `${preset.token} `});
        });
        return out.slice(0, config.separateSaveAction ? Math.max(saved.length, 11) : 11);
    };
    const rememberSearch = () => {
        const text = serialize(liveLens(), schema).trim();
        if (!text || queryIssue(input.value, schema)) return;
        const recents = recentSearches().filter(entry => entry !== text);
        try { config.app.saveLocalStorage(recentKey, [text, ...recents].slice(0, 6)); }
        catch { /* A storage error must not prevent opening the title. */ }
    };
    // A completed search must leave the controls below the field reachable.
    // Keep suggestions for prefixes such as genre:cr and discovery via runtime:.
    const completedFilter = (fragment: string) => {
        if (!config.separateSaveAction || !fragment.includes(':')) return false;
        const token = parse(fragment, schema).tokens[0];
        if (!token || queryIssue(fragment, schema)) return false;
        const type = schema.fields[token.key].type;
        if (type !== 'multi' && type !== 'enum') return true;
        const values = state.allFacets?.[token.key] ?? [];
        return fragment.endsWith('"') || token.values?.every(value => values.some(entry => fold(entry.value) === fold(value)));
    };
    // Starters show when an empty field is focused, not after every token.
    const renderSuggestions = ({starters = false} = {}) => {
        const fragment = currentFragment();
        const focused = doc.activeElement === input;
        const showStarters = focused && !fragment && !input.value.trim() && (!config.separateSaveAction || !state.lens.tokens.length) && (starters || state.startersOpen);
        state.startersOpen = showStarters;
        state.suggestions = !focused || completedFilter(fragment) ? [] : fragment ? suggest(fragment, schema, state.allFacets || {}, {limit: 7}) : (showStarters ? starterSuggestions() : []);
        suggestEl.empty();
        suggestEl.hidden = !state.suggestions.length;
        state.suggestActive = Math.min(state.suggestActive, Math.max(0, state.suggestions.length - 1));
        if (config.separateSaveAction && showStarters && state.suggestions[0]?.detail === 'Saved') {
            suggestEl.createDiv({cls: 'jp-saved-heading', text: 'Saved searches', attr: {role: 'presentation'}});
        }
        state.suggestions.forEach((entry, index) => {
            const button = suggestEl.createEl('button', {cls: index === state.suggestActive ? 'is-active' : '', attr: {type: 'button', role: 'option'}});
            const label = button.createSpan({cls: 'jp-suggest-label'});
            if (entry.icon) icon(label.createSpan({cls: 'jp-suggest-icon'}), entry.icon);
            label.createSpan({text: entry.label});
            if (entry.detail) button.createEl('small', {text: entry.detail});
            // pointerdown beats the input's blur on touch and mouse alike.
            if (config.separateSaveAction) {
                // Let a swipe scroll a long list of saved searches without picking one.
                button.tabIndex = -1;
                button.addEventListener('mousedown', event => event.preventDefault());
                button.addEventListener('click', () => acceptSuggestion(index));
                if (index === state.suggestActive && index > 0) suggestEl.scrollTop = Math.max(0, button.offsetTop + button.offsetHeight - suggestEl.clientHeight);
            } else button.addEventListener('pointerdown', event => { event.preventDefault(); acceptSuggestion(index); });
        });
    };
    const acceptSuggestion = (index: number) => {
        const entry = state.suggestions[index];
        if (!entry) return;
        state.suggestionChosen = false;
        if (entry.replaceAll != null) {
            if (config.separateSaveAction) state.startersOpen = false;
            const parsed = parse(entry.replaceAll, schema);
            state.lens = {...state.lens, tokens: parsed.tokens.map(canonical)};
            input.value = editableText(parsed.text);
            state.suggestActive = 0;
            update();
            if (config.compact) input.blur(); else input.focus();
            renderSuggestions();
            return;
        }
        const insert = entry.insert ?? '';
        const caret = input.selectionStart ?? input.value.length;
        const start = input.value.slice(0, caret).length - currentFragment().length;
        input.value = `${input.value.slice(0, start)}${insert}${input.value.slice(caret).replace(/^\S*/u, '')}`;
        const nextCaret = start + insert.length;
        input.setSelectionRange(nextCaret, nextCaret);
        state.suggestActive = 0;
        if (!entry.keepOpen) commitTyped();
        update();
        input.focus();
        renderSuggestions();
    };

    /* ---------------------------------------------- facet bar */
    const showMenu = (menu: Menu, anchor: HTMLElement, below = true) => {
        const rect = anchor.getBoundingClientRect();
        menu.showAtPosition({x: rect.left, y: below ? rect.bottom + 4 : rect.top - 8}, doc);
    };
    const openFacetMenu = (fieldKey: string, anchor: HTMLElement, {exclude = false} = {}) => {
        const def = schema.fields[fieldKey];
        const entries = state.allFacets?.[fieldKey] || [];
        const menu = new Menu();
        if (exclude) menu.addItem(item => item.setTitle(`Exclude ${def.label.toLowerCase()}`).setIcon('minus-circle').setDisabled(true));
        const shown = entries.slice(0, 24);
        shown.forEach(entry => {
            menu.addItem(item => {
                const title = createFragment();
                title.append(createSpan({text: entry.label ?? String(entry.value)}), createSpan({text: `  ${entry.count}`, cls: 'library-picker-facet-count'}));
                item.setTitle(title);
                item.setChecked(Boolean(exclude ? entry.excluded : (entry.active || entry.excluded)));
                if (entry.excluded) item.setIcon('minus-circle');
                item.onClick(event => {
                    state.lens = toggleValue(state.lens, fieldKey, entry.value, {exclude: exclude || Boolean((event as MouseEvent | undefined)?.altKey)});
                    update();
                });
            });
        });
        if (entries.length > shown.length) {
            menu.addSeparator();
            menu.addItem(item => item.setTitle(`Search ${entries.length} ${def.label.toLowerCase()} values…`).setIcon('search').onClick(() => {
                input.value = `${input.value.trim() ? `${input.value.trim()} ` : ''}${fieldKey}:`;
                input.focus();
                update();
                renderSuggestions();
            }));
        }
        menu.addSeparator();
        menu.addItem(item => item.setTitle(exclude ? 'Include instead…' : 'Exclude…').setIcon(exclude ? 'plus-circle' : 'minus-circle').onClick(() => {
            // Reopen on the next frame: the current menu is still closing.
            win.requestAnimationFrame(() => openFacetMenu(fieldKey, anchor, {exclude: !exclude}));
        }));
        if (state.lens.tokens.some(token => token.key === fieldKey)) {
            menu.addItem(item => item.setTitle(`Clear ${def.label.toLowerCase()}`).setIcon('x').onClick(() => {
                state.lens = {...state.lens, tokens: state.lens.tokens.filter(token => token.key !== fieldKey)};
                update();
            }));
        }
        showMenu(menu, anchor);
    };
    const clearTokens = () => {
        state.lens = {...state.lens, tokens: []};
        input.value = editableText(parse(input.value, schema).text);
        update();
    };
    const renderFacets = () => {
        facetsEl.empty();
        const live = liveLens();
        if (config.compact) {
            const keys = [...(config.facets || []), ...(config.flags || [])];
            const active = live.tokens.filter(token => keys.includes(token.key)).length;
            const button = facetsEl.createEl('button', {text: `Filters${active ? ` · ${active}` : ''}`, attr: {type: 'button', 'aria-haspopup': 'menu'}});
            button.addEventListener('click', () => {
                const menu = new Menu();
                (config.facets || []).forEach(key => {
                    const def = schema.fields[key], entries = state.allFacets?.[key] || [];
                    if (!def || entries.length < 2 && !live.tokens.some(token => token.key === key)) return;
                    menu.addItem(item => item.setTitle(def.label).setChecked(live.tokens.some(token => token.key === key)).onClick(() => win.requestAnimationFrame(() => openFacetMenu(key, button))));
                });
                (config.flags || []).forEach(key => {
                    const def = schema.fields[key]; if (!def) return;
                    menu.addItem(item => item.setTitle(def.label).setChecked(live.tokens.some(token => token.key === key)).onClick(() => { state.lens = toggleFlag(state.lens, key); update(); }));
                });
                if (live.tokens.length) { menu.addSeparator(); menu.addItem(item => item.setTitle('Clear filters').setIcon('x').onClick(clearTokens)); }
                showMenu(menu, button);
            });
            // Phone: one controls row under search: Filters leading, sort and view trailing.
            const trail = facetsEl.createDiv({cls: 'jp-facet-trail'});
            trail.append(sortButton, viewSeg);
            facetsEl.hidden = false;
            return;
        }
        (config.facets || []).forEach(key => {
            const def = schema.fields[key];
            const entries = state.allFacets?.[key] || [];
            if (!def || entries.length < 2 && !live.tokens.some(token => token.key === key)) return;
            const active = live.tokens.filter(token => token.key === key);
            const chip = facetsEl.createEl('button', {cls: `jp-chip${active.some(token => !token.negate) ? ' is-active' : active.length ? ' is-negated' : ''}`, attr: {type: 'button', 'aria-haspopup': 'menu'}});
            const valueText = active.length ? active.map(token => describeToken(token, schema)).join(', ') : def.label;
            chip.createSpan({text: valueText.length > 28 ? `${valueText.slice(0, 27)}…` : valueText});
            icon(chip.createSpan({cls: 'library-picker-icon'}), 'chevron-down');
            chip.addEventListener('click', () => openFacetMenu(key, chip));
        });
        const flags = (config.flags || []).filter(key => schema.fields[key]);
        if (flags.length && facetsEl.childElementCount) facetsEl.createDiv({cls: 'jp-divider'});
        flags.forEach(key => {
            const def = schema.fields[key];
            const entry = state.allFacets?.[key]?.[0];
            const token = live.tokens.find(item => item.key === key);
            if (!token && !entry?.count) return;
            const negated = Boolean(token && (token.negate === (token.values?.[0] !== false)));
            const chip = facetsEl.createEl('button', {cls: `jp-chip${token ? (negated ? ' is-negated' : ' is-active') : ''}`, attr: {type: 'button', 'aria-pressed': String(Boolean(token))}});
            if (def.icon) icon(chip.createSpan({cls: 'library-picker-icon'}), def.icon);
            chip.createSpan({text: negated ? `Not ${def.label.toLowerCase()}` : def.label});
            if (!token && entry) chip.createSpan({cls: 'jp-chip-count', text: String(entry.count)});
            chip.addEventListener('click', () => { state.lens = toggleFlag(state.lens, key); update(); });
        });
        if (live.tokens.length) {
            const clear = facetsEl.createEl('button', {cls: 'jp-chip is-quiet', text: 'Clear', attr: {type: 'button'}});
            clear.addEventListener('click', clearTokens);
        }
        facetsEl.hidden = !facetsEl.childElementCount;
    };

    /* ---------------------------------------------- sort menu */
    sortButton.addEventListener('click', () => {
        const menu = new Menu();
        // Keep an imported order intelligible until the user chooses a new one.
        schema.sorts.filter(sort => sort.suggest !== false || sort.key === state.lens.sort).forEach(sort => menu.addItem(item => item.setTitle(sort.label).setChecked(state.lens.sort === sort.key).onClick(() => {
            const same = state.lens.sort === sort.key;
            state.lens.sort = sort.key;
            state.lens.direction = same ? (state.lens.direction === 'desc' ? 'asc' : 'desc') : (sort.direction || 'asc');
            writePrefs(config.id, {sort: state.lens.sort, direction: state.lens.direction});
            update();
        })));
        if (state.lens.sort) {
            menu.addSeparator();
            ([['asc', 'Ascending', 'arrow-up'], ['desc', 'Descending', 'arrow-down']] as Array<[LensDirection, string, string]>).forEach(([key, label, name]) => menu.addItem(item => item.setTitle(label).setIcon(name).setChecked((state.lens.direction || 'asc') === key).onClick(() => {
                state.lens.direction = key;
                writePrefs(config.id, {direction: key});
                update();
            })));
        }
        if (schema.groups.length) {
            menu.addSeparator();
            [{key: '', label: 'No grouping'}, ...schema.groups].forEach(group => menu.addItem(item => item.setTitle(group.key ? `Group by ${group.label.toLowerCase()}` : group.label).setChecked((state.lens.group || '') === group.key).onClick(() => {
                state.lens.group = group.key;
                writePrefs(config.id, {group: group.key});
                update();
            })));
        }
        const saved = config.saved;
        if (saved) {
            const currentText = serialize(liveLens(), schema).trim();
            // Older sheets wrote aliases and raw casing. Offer each matching name independently.
            const query = fold(currentText);
            const matches = saved.list().filter(entry => entry.lens === currentText || fold(serialize(parse(entry.lens, schema), schema)) === query);
            if (matches.length || (currentText && !config.separateSaveAction)) menu.addSeparator();
            for (const existing of matches) menu.addItem(item => item.setTitle(`Remove “${existing.name}”`).setIcon('bookmark-minus').onClick(() => {
                const current = saved.list().find(entry => entry.name === existing.name);
                if (!current || current.lens !== existing.lens || current.at !== existing.at) {
                    new Notice('This saved search changed. Choose it again.');
                    return;
                }
                void saved.remove(existing.name).then(update, () => { new Notice('Couldn’t remove the search'); });
            }));
            if (!matches.length && currentText && !config.separateSaveAction) menu.addItem(item => item.setTitle('Save search…').setIcon('bookmark-plus').onClick(() => askName('Save search', suggestName(), name => {
                void saved.save(name, currentText).then(update, () => { new Notice('Couldn’t save the search'); });
            })));
        }
        const copy = config.copy, shown = state.result?.items ?? [];
        if (copy && shown.length) {
            const sources = shown.map(row => copy.source(row)), what = copy.what(sources.length);
            appendCopyMenu(menu, sources, what, root.ownerDocument);
        }
        showMenu(menu, sortButton);
    });
    const suggestName = () => {
        const lens = liveLens();
        return [...lens.tokens.map(token => describeToken(token, schema)), lens.text ? `"${lens.text}"` : ''].filter(Boolean).join(' · ').slice(0, 60);
    };
    // A small in-sheet prompt (no window.prompt, which mobile Obsidian lacks).
    let promptSeq = 0;
    const askName = (title: string, initial: string, onDone: (name: string) => void) => {
        root.querySelector(':scope > .jp-peek')?.remove();
        const layer = root.createDiv({cls: 'jp-peek'});
        const card = layer.createDiv({cls: 'jp-peek-card is-prompt'});
        const titleId = `${config.id.replace(/[^\w-]/gu, '-')}-prompt-${++promptSeq}`;
        card.createDiv({cls: 'jp-peek-title', text: title, attr: {id: titleId}});
        const nameField = card.createEl('input', {cls: 'jp-prompt-input', attr: {type: 'text', 'aria-labelledby': titleId}});
        nameField.value = initial;
        const row = card.createDiv({cls: 'jp-peek-actions'});
        const cancel = row.createEl('button', {text: 'Cancel', attr: {type: 'button'}});
        const save = row.createEl('button', {cls: 'mod-cta', text: 'Save', attr: {type: 'button'}});
        const close = () => { layer.remove(); input.focus(); };
        const done = () => { const name = nameField.value.trim(); if (!name) return; layer.remove(); onDone(name); };
        cancel.addEventListener('click', close);
        save.addEventListener('click', done);
        nameField.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); done(); }
            else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        });
        nameField.focus({preventScroll: true});
        nameField.select();
    };

    /* ---------------------------------------------- results */
    const pick = (row: R) => { rememberSearch(); config.onPick?.(row); };
    const coverEl = (parentEl: HTMLElement, item: PickerItem) => {
        const cover = parentEl.createDiv({cls: 'jp-cover'});
        const fallback = pickerImageUrl(item.cover);
        if (fallback) {

            const src = item.thumb ? item.thumbKnown : fallback;
            const img = cover.createEl('img', {attr: {alt: '', loading: 'lazy', decoding: 'async'}});
            if (src) img.src = src; else void item.thumb!().then(thumb => {img.src = thumb ?? fallback;});
            const shown = () => img.addClass('is-loaded');
            if (img.complete && img.naturalWidth) shown(); else img.addEventListener('load', shown, {once: true});
            img.addEventListener('error', () => { img.remove(); typographic(); }, {once: true});
        } else typographic();
        return cover;
        function typographic(): void {
            if (config.separateSaveAction && parentEl.classList.contains('jp-card')) {
                // The caption already names this result. Preserve any signals painted before an image failed.
                setIcon(cover.createSpan({attr: {'aria-hidden': 'true'}}), item.icon || 'image');
                return;
            }
            setIcon(cover, item.icon || 'image');
            cover.addClass('is-typographic');
            cover.createSpan({cls: 'jp-cover-title', text: item.title});
        }
    };
    // Rows are reused across keystrokes: same row, same look → same node.
    const elementCache = new WeakMap<R, {signature: string; node: HTMLElement; button: HTMLElement}>();
    const indexOf = (el: HTMLElement) => Number(el.dataset.index);
    const renderItem = (container: HTMLElement, row: R, index: number) => {
        const item = config.item(row);
        const selected = Boolean(config.isSelected?.(row));
        const grid = state.view === 'grid';
        const signature = [state.view, selected, false, item.title, item.year, item.meta, item.badge, item.cover, item.signals?.favorite, item.signals?.downloaded].join('|');
        const cached = elementCache.get(row);
        if (cached?.signature === signature) {
            cached.button.dataset.index = String(index);
            container.appendChild(cached.node);
            return cached.button;
        }
        const el = container.createEl('button', {cls: `${grid ? 'jp-card' : 'jp-row'}${selected ? ' is-selected' : ''}`, attr: {type: 'button', role: 'option', 'aria-selected': String(selected), 'data-index': String(index)}});
        if (grid) {
            const cover = coverEl(el, item);

            if (item.signals) paintPosterSignals(cover, item.signals); else if (item.badge) cover.createSpan({cls: 'jp-badge', text: item.badge});
            icon(cover.createSpan({cls: 'jp-check', attr: {'aria-hidden': 'true'}}), 'check');
            el.createDiv({cls: 'jp-name', text: item.title});
            const meta = [item.year, item.metaShort ?? item.meta].filter(Boolean).join(' · ');
            if (meta) el.createDiv({cls: 'jp-meta', text: meta});
        } else {
            coverEl(el, item);
            const copy = el.createDiv({cls: 'jp-copy'});
            const name = copy.createDiv({cls: 'jp-name', text: item.title});
            if (item.year) name.createEl('small', {text: item.year});
            // Phones give the title the full width: the badge leads the detail line.
            const badgeInline = Boolean(config.compact && item.badge);
            if (item.meta || badgeInline || item.signals?.favorite || item.signals?.downloaded) {
                const meta = copy.createDiv({cls: 'jp-meta'});
                if (item.signals) paintRowGlyphs(meta, item.signals);
                if (badgeInline) meta.createSpan({cls: `jp-badge is-inline${item.badgeTone ? ` is-${item.badgeTone}` : ''}`, text: item.badge});
                // The inline badge already says the status, so the line keeps only the name.
                const line = badgeInline ? item.metaShort ?? item.meta : item.meta;
                if (line) meta.appendText(line);
            }
            const trail = el.createDiv({cls: 'jp-trail', attr: {'aria-hidden': 'true'}});
            if (item.badge && !badgeInline) trail.createSpan({cls: `jp-badge${item.badgeTone ? ` is-${item.badgeTone}` : ''}`, text: item.badge});
            icon(trail.createSpan({cls: 'jp-check'}), 'check');
        }
        el.addEventListener('click', () => { setActive(indexOf(el), false); pick(row); });
        // Desktop double-click confirms; a second tap only toggles, so a stray double-tap on a phone never writes.
        el.addEventListener('dblclick', event => { event.preventDefault(); rememberSearch(); config.onConfirm?.(row); });
        el.addEventListener('mousemove', () => { if (state.active !== indexOf(el)) setActive(indexOf(el), false); });
        if (config.onContext) {
            el.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); config.onContext?.(row, {x: event.clientX, y: event.clientY}); });
            longPress(el, at => config.onContext?.(row, at));
        }
        elementCache.set(row, {signature, node: el, button: el});
        return el;
    };

    let observer: IntersectionObserver | null = null;
    let container: HTMLElement | null = null;
    const appendChunk = () => {
        if (!container) return;
        const end = Math.min(state.flat.length, state.rendered + CHUNK);
        for (let i = state.rendered; i < end; i += 1) {
            const entry = state.flat[i];
            if ('header' in entry) {
                const header = container.createDiv({cls: 'jp-group'});
                header.createSpan({text: entry.header});
                header.createEl('small', {text: String(entry.count)});
            } else renderItem(container, entry.row, entry.index);
        }
        state.rendered = end;
        results.querySelector(':scope > .jp-more')?.remove();
        if (state.rendered < state.flat.length) {
            const more = results.createDiv({cls: 'jp-more'});
            observer?.disconnect();
            const Observer = (win as unknown as {IntersectionObserver?: typeof IntersectionObserver}).IntersectionObserver;
            if (!Observer) return;
            observer = new Observer(entries => { if (entries.some(entry => entry.isIntersecting) && state.rendered < state.flat.length) appendChunk(); }, {root: results, rootMargin: '600px'});
            observer.observe(more);
        }
    };
    const renderState = () => {
        const context: PickerEmptyContext = {lens: liveLens(), total: state.rows.length, clear: () => setLens({tokens: [], text: parse(input.value, schema).text}), clearSearch: () => setLens({tokens: [], text: ''})};
        const spec = config.empty?.(context) || {icon: 'search', title: 'No matches'};
        const box = results.createDiv({cls: 'jp-state'});
        icon(box.createDiv({cls: 'jp-state-icon'}), spec.icon || 'search');
        box.createDiv({cls: 'jp-state-title', text: spec.title});
        if (spec.actions?.length) {
            const row = box.createDiv({cls: 'jp-state-actions'});
            spec.actions.forEach(action => row.createEl('button', {text: action.text, attr: {type: 'button'}}).addEventListener('click', action.onClick));
        }
    };
    const renderResults = ({keepScroll = false} = {}) => {
        const scrollTop = results.scrollTop;
        observer?.disconnect();
        results.empty();
        state.flat = [];
        state.rendered = 0;
        const result = state.result;
        if (!result?.items.length) {
            state.active = -1;
            win.clearTimeout(previewTimer);
            previewRow = null;
            aside?.empty();
            renderState();
            return;
        }
        let index = 0;
        const grouped = result.groups.length > 1 || result.groups[0]?.[0];
        result.groups.forEach(([name, rows]) => {
            if (grouped) state.flat.push({header: name, count: rows.length});
            rows.forEach(row => state.flat.push({row, index: index++}));
        });
        const list = container = results.createDiv({cls: state.view === 'grid' ? 'jp-grid' : 'jp-list', attr: {role: 'listbox', 'aria-multiselectable': String(config.multi !== false)}});
        appendChunk();
        while (keepScroll && state.rendered < state.flat.length && list.scrollHeight < scrollTop + results.clientHeight) appendChunk();
        if (keepScroll) results.scrollTop = scrollTop;
        if (state.active >= 0 && !results.querySelector(`[data-index="${state.active}"]`)) state.active = -1;
        highlight();
    };
    const itemEls = () => [...results.querySelectorAll<HTMLElement>('[data-index]')];
    const highlight = (scroll = false) => {
        schedulePreview();
        itemEls().forEach(el => el.classList.toggle('is-active', Number(el.dataset.index) === state.active));
        if (scroll) results.querySelector(`[data-index="${state.active}"]`)?.scrollIntoView({block: 'nearest'});
    };
    const setActive = (index: number, scroll = true) => {
        const total = state.result?.items.length || 0;
        if (!total) return;
        state.active = Math.max(0, Math.min(total - 1, index));
        while (state.rendered < state.flat.length && !results.querySelector(`[data-index="${state.active}"]`)) appendChunk();
        highlight(scroll);
    };
    const columns = () => {
        if (state.view !== 'grid') return 1;
        const cards = itemEls();
        if (cards.length < 2) return 1;
        const top = cards[0].offsetTop;
        const index = cards.findIndex(el => el.offsetTop !== top);
        return index > 0 ? index : cards.length;
    };

    /* ---------------------------------------------- preview */
    // Values may be text, {text, link} (a vault note: opens in a new tab, page preview on hover), {text, url} or a list.
    let previewRow: R | null = null;
    let previewTimer = 0;
    const previewTokens = new WeakMap<HTMLElement, object>();
    const renderValue = (el: HTMLElement, value: FactValue | null | undefined) => {
        if (Array.isArray(value)) { value.forEach((entry, index) => { if (index) el.appendText(', '); renderValue(el, entry); }); return; }
        if (!value || typeof value !== 'object') { el.appendText(value ?? ''); return; }
        const link = value.link;
        if (link) {
            const a = el.createEl('a', {cls: 'internal-link', text: value.text, attr: {href: link, 'data-href': link}});
            a.addEventListener('click', event => { event.preventDefault(); void app.workspace.openLinkText(link, '', true); });
            a.addEventListener('mouseover', event => app.workspace.trigger('hover-link', {event, source: 'preview', hoverParent: root, targetEl: a, linktext: link}));
            return;
        }
        if (value.url) { el.createEl('a', {cls: 'external-link', text: value.text, attr: {href: value.url, target: '_blank', rel: 'noopener'}}); return; }
        el.appendText(value.text ?? '');
    };
    const renderPreviewInto = async (box: HTMLElement, row: R) => {
        if (destroyed || !root.contains(box)) return;
        const token = {};
        previewTokens.set(box, token);
        box.empty();
        const item = config.item(row);
        const head = box.createDiv({cls: 'jp-peek-head'});
        coverEl(head.createDiv({cls: 'jp-peek-cover'}), item);
        const titles = head.createDiv({cls: 'jp-peek-titles'});
        titles.createDiv({cls: 'jp-peek-title', text: item.title});
        const sub = [item.year, item.badge].filter(Boolean).join(' · ');
        if (sub) titles.createDiv({cls: 'jp-peek-sub', text: sub});
        const body = box.createDiv({cls: 'jp-peek-body'});
        body.createDiv({cls: 'jp-bone is-title'});
        body.createDiv({cls: 'jp-bone is-meta'});
        body.createDiv({cls: 'jp-bone is-meta'});
        let details: PickerPreview | null = null;
        try { details = await config.preview!(row); } catch { details = null; }
        // A replaced, removed or disposed pane drops this result.
        if (destroyed || previewTokens.get(box) !== token || !root.contains(box)) return;
        body.empty();
        if (!details) { if (item.meta) body.createDiv({cls: 'jp-peek-empty', text: item.meta}); return; }
        const facts = (details.facts || []).filter(fact => fact && (Array.isArray(fact[1]) ? fact[1].length : fact[1]));
        if (facts.length) {
            const list = body.createDiv({cls: 'jp-peek-facts'});
            facts.forEach(([label, value]) => {
                const fact = list.createDiv({cls: 'jp-peek-fact'});
                fact.createSpan({text: label});
                if (Array.isArray(value) || (value && typeof value === 'object')) fact.addClass('is-rich');
                renderValue(fact.createSpan(), value);
            });
        }
        if (details.overview) {
            const p = body.createEl('p', {cls: 'jp-peek-overview', text: details.overview});
            if (box === aside) { p.addClass('is-clamped'); p.addEventListener('click', () => p.toggleClass('is-clamped', !p.hasClass('is-clamped'))); }
        }
        if (details.people?.length) renderValue(body.createDiv({cls: 'jp-peek-people'}), details.people.slice(0, 8));
        if (details.links?.length) { const links = body.createDiv({cls: 'jp-peek-links'}); details.links.forEach(link => renderValue(links, link)); }
    };
    const schedulePreview = () => {
        if (destroyed || !aside) return;
        win.clearTimeout(previewTimer);
        previewTimer = win.setTimeout(() => {
            if (destroyed) return;
            const items = state.result?.items || [];
            const row = items[state.active] || items.find(candidate => config.isSelected?.(candidate)) || items[0] || null;
            if (row === previewRow && aside.childElementCount) return;
            previewRow = row;
            if (!row) { aside.empty(); return; }
            void renderPreviewInto(aside, row);
        }, 140);
    };

    /* ---------------------------------------------- footer */
    const renderFooter = () => {
        const footer = config.footer || {};
        summary.empty();
        const text = footer.summary?.() || '';
        if (text) summary.createSpan({text});
        if (!text && !config.compact) {
            const hint = summary.createSpan({cls: 'jp-hint'});
            hint.createEl('kbd', {text: '↑↓'}); hint.appendText(' move · ');
            hint.createEl('kbd', {text: '↵'}); hint.appendText(' pick · ');
            hint.createEl('kbd', {text: '⌘↵'}); hint.appendText(' add');
        }
        if (!primary) {
            const button = primary = actions.createEl('button', {cls: 'mod-cta', attr: {type: 'button'}});
            button.addEventListener('click', () => { if (!button.disabled) footer.onPrimary?.(); });
        }
        primary.textContent = footer.primaryText?.() || 'Add';
        primary.disabled = footer.primaryEnabled ? !footer.primaryEnabled() : false;
    };

    /* ---------------------------------------------- update loop */
    const compute = ({keepScroll = false} = {}) => {
        if (destroyed) return;
        const lens = liveLens();
        if (!state.prepared) state.prepared = prepare(state.rows, schema);
        const activeRow = state.result?.items[state.active];
        state.result = run(state.rows, lens, schema, {prepared: state.prepared, facets: [...(config.facets || []), ...(config.flags || [])]});
        // Display indices exclude group headings. Use the same order for preview, copy and activation.
        if (state.result.groups.length > 1) state.result.items = state.result.groups.flatMap(([, group]) => group);
        state.active = activeRow ? state.result.items.indexOf(activeRow) : -1;
        state.allFacets = state.result.facets;
        root.toggleClass('has-results', state.rows.length > 0);
        const total = state.rows.length, shown = state.result.items.length;
        countEl.textContent = config.countLabel?.(shown, total) ?? (shown === total ? total.toLocaleString() : `${shown.toLocaleString()} of ${total.toLocaleString()}`);
        input.placeholder = config.placeholder?.(lens) || 'Search';
        renderTokens();
        renderFacets();
        renderResults({keepScroll});
        renderFooter();
        if (state.startersOpen) renderSuggestions();
        config.onLensChange?.(lens);
    };
    const update = () => { state.active = -1; compute(); };

    /* ---------------------------------------------- keyboard */
    input.addEventListener('input', event => {
        state.startersOpen = false;
        if (!(event as InputEvent).isComposing && /\s$/u.test(input.value)) commitTyped();
        state.suggestActive = 0;
        state.suggestionChosen = false;
        update();
        renderSuggestions({starters: config.separateSaveAction && !input.value && !state.lens.tokens.length});
    });
    input.addEventListener('focus', () => { state.suggestionChosen = false; renderSuggestions({starters: true}); });
    input.addEventListener('blur', () => win.setTimeout(() => { if (config.separateSaveAction && doc.activeElement === input) return; suggestEl.hidden = true; state.startersOpen = false; }, 120));
    input.addEventListener('keydown', event => {
        if (event.isComposing) return;
        const suggesting = !suggestEl.hidden && state.suggestions.length;
        if (suggesting && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            state.suggestionChosen = true;
            state.suggestActive = (state.suggestActive + (event.key === 'ArrowDown' ? 1 : -1) + state.suggestions.length) % state.suggestions.length;
            renderSuggestions();
            return;
        }
        // A suggested preset must not replace a valid typed filter on Enter or while tabbing to Save.
        const accept = event.key === 'Tab' ? !event.shiftKey && !config.separateSaveAction
            : event.key === 'Enter' && !event.metaKey && !event.ctrlKey;
        if (suggesting && accept && (state.suggestionChosen || !parse(currentFragment(), schema).tokens.length)) {
            event.preventDefault();
            acceptSuggestion(state.suggestActive);
            return;
        }
        if (suggesting && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); suggestEl.hidden = true; return; }
        if (event.key === 'Backspace' && input.selectionStart === 0 && input.selectionEnd === 0 && state.lens.tokens.length) {
            event.preventDefault();
            state.lens = removeToken(state.lens, state.lens.tokens.length - 1);
            update();
            return;
        }
        if (event.key === 'ArrowDown') { event.preventDefault(); setActive(state.active + 1); results.focus({preventScroll: true}); return; }
        if (event.key === 'Enter' && !(event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            const issue = queryIssue(input.value, schema);
            if (issue) { new Notice(issue); return; }
            commitTyped();
            suggestEl.hidden = true;
            if (config.compact) input.blur();
            update();
            if (state.result?.items.length === 1) pick(state.result.items[0]);
        }
    });
    // iOS pattern: dragging the results puts the keyboard away.
    if (config.compact) results.addEventListener('touchstart', () => { if (doc.activeElement === input) input.blur(); }, {passive: true});
    results.addEventListener('focusin', event => {
        const option = event.target as HTMLElement;
        if (option.matches('[data-index]')) setActive(indexOf(option), false);
    });
    results.addEventListener('keydown', event => {
        const items = state.result?.items ?? [];
        if (!items.length) return;
        // Return on a tab-focused button belongs to that button, even after mouse movement.
        if ((event.target as HTMLElement).matches('[data-index]')) {
            if (event.key === 'Enter' || event.key === ' ') return;
            if (event.key.startsWith('Arrow')) {
                setActive(indexOf(event.target as HTMLElement), false);
                results.focus({preventScroll: true});
            }
        }
        const step = columns();
        if (event.key === 'ArrowDown') { event.preventDefault(); setActive(state.active + step); }
        else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (state.active - step < 0) { state.active = -1; highlight(); input.focus(); }
            else setActive(state.active - step);
        } else if (state.view === 'grid' && event.key === 'ArrowRight') { event.preventDefault(); setActive(state.active + 1); }
        else if (state.view === 'grid' && event.key === 'ArrowLeft') { event.preventDefault(); setActive(state.active - 1); }
        else if ((event.key === 'Enter' || event.key === ' ') && !(event.metaKey || event.ctrlKey) && state.active >= 0) { event.preventDefault(); pick(items[state.active]); }
        else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) input.focus();
    });
    root.addEventListener('keydown', event => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            if (primary && !primary.disabled) config.footer?.onPrimary?.();
        } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
            event.preventDefault();
            input.focus();
            input.select();
        }
    });

    // During Back the host can lay out the rows before it allows focus to
    // leave the navigation button. Retry only a refused focus, never a lost
    // one. Do not replay the query, highlight, or scroll during these retries.
    let cancelReturnFocus: (() => void) | undefined;
    const focusReturnedResults = (row: R) => {
        cancelReturnFocus?.();
        const previous = doc.activeElement;
        results.focus({preventScroll: true});
        if (doc.activeElement === results || doc.activeElement !== previous) return;
        const events = ['pointerdown', 'touchstart', 'wheel', 'keydown', 'focusin', 'input'] as const;
        let timer = 0;
        const cancel = () => {
            win.clearTimeout(timer);
            for (const name of events) win.removeEventListener(name, cancel, true);
            win.removeEventListener('blur', cancel);
            cancelReturnFocus = undefined;
        };
        cancelReturnFocus = cancel;
        for (const name of events) win.addEventListener(name, cancel, {capture: true, passive: true});
        win.addEventListener('blur', cancel);
        const retry = (delay: number) => {
            timer = win.setTimeout(() => {
                if (!results.isConnected || destroyed || doc.activeElement !== previous ||
                    state.result?.items[state.active] !== row) return cancel();
                results.focus({preventScroll: true});
                if (doc.activeElement !== previous || delay >= 256 || !cancelReturnFocus) cancel();
                else retry(delay * 2);
            }, delay);
        };
        retry(16);
    };

    /* ---------------------------------------------- controller */
    update();
    // Inline in a note: never steals focus from the page on render.
    return {
        root, input,
        place(row) {
            const el = elementCache.get(row)?.button;
            if (!el || !results.contains(el) || !results.clientHeight) return;
            const offset = el.getBoundingClientRect().top - results.getBoundingClientRect().top;
            if (offset >= results.clientHeight || offset + el.getBoundingClientRect().height <= 0) return;
            return {lens: {...state.lens, tokens: [...state.lens.tokens]}, query: input.value, view: state.view, offset};
        },
        restore(row, place) {
            if (destroyed || !results.clientHeight || state.view !== place.view || !state.rows.includes(row)) return false;
            // Validate against current metadata before replacing the fresh search. Keep the
            // exact typed fragment separate from committed chips, including its whitespace.
            const restored = liveLensOf({lens: place.lens, allFacets: state.allFacets}, place.query, schema);
            if (!run([row], restored, schema).items.length) return false;
            state.lens = place.lens;
            input.value = place.query;
            update();
            const index = state.result?.items.indexOf(row) ?? -1;
            if (index < 0) return false;
            setActive(index, false);
            const el = elementCache.get(row)!.button;
            const offset = Math.min(results.clientHeight - 1, Math.max(1 - el.getBoundingClientRect().height, place.offset));
            const top = results.scrollTop + el.getBoundingClientRect().top - results.getBoundingClientRect().top - offset;
            // The anchor can be the last card of a chunk. Populate what comes below
            // it before assigning scrollTop, otherwise the browser clamps the position.
            while (state.rendered < state.flat.length && results.scrollHeight < top + results.clientHeight) appendChunk();
            results.scrollTop = top;
            focusReturnedResults(row);
            return true;
        },
        get lens() { return liveLens(); },
        get items() { return state.result?.items || []; },
        get rows() { return state.rows; },
        setRows(rows) { state.rows = rows || []; state.prepared = null; compute({keepScroll: config.separateSaveAction}); },
        refresh() { compute({keepScroll: true}); },
        refreshFooter: renderFooter,
        askName, setLens,
        focus() { input.focus(); },
        destroy() { destroyed = true; cancelReturnFocus?.(); observer?.disconnect(); win.clearTimeout(previewTimer); root.remove(); },
    };
}
