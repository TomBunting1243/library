

import {Keymap, Menu, Notice, SuggestModal, type App, type TFile} from 'obsidian';
import {addReferenceAlias, createReferencePage, kindOfSource, type NameSource, type ReferenceKind} from './reference-page';
import {aliasIndex, resolveName} from './reference-resolve';
import {isReferenceFile} from './reference-eligibility';
import {fetchSummary, plainMatch, saveWikipedia, searchArticles, type WikiChoice, type WikiDeps, type WikiSummary} from './reference-wiki';
import {undoNotice} from './production-edits';
import {wikipediaRequest} from './wikipedia-request';
import {refusalLine} from './reference-undo';


export const aliasFailed = (error: unknown): void => {new Notice(refusalLine(error, 'Couldn’t add that name · try again'));};
import type {SubjectResolution} from './subject-display';

export type NameState = 'page' | 'missing' | 'junk';
export interface ReferenceNames {forHeader(sourcePath?: string): ReferenceNames; stater(): (name: string) => NameState; resolver(): (name: string) => SubjectResolution; tap(name: string, source: NameSource, anchor: HTMLElement, event?: MouseEvent): void;}

/** Native picker of existing reference pages, for "Same as another page…". */
class PagePicker extends SuggestModal<TFile> {
    constructor(app: App, private name: string, private chosen: (page: TFile) => void) {super(app); this.setPlaceholder(`Which page is ${name}?`);}
    getSuggestions(query: string): TFile[] {const q = query.trim().toLowerCase(); return this.app.vault.getMarkdownFiles().filter(f => isReferenceFile(this.app, f) && f.basename.toLowerCase().includes(q)).slice(0, 40);}
    renderSuggestion(file: TFile, el: HTMLElement): void {el.createDiv({text: file.basename}); el.createDiv({cls: 'library-reference-pick-path', text: file.parent?.path ?? ''});}
    onChooseSuggestion(file: TFile): void {this.chosen(file);}
}
const NONE: WikiChoice = {title: '', description: ''};
/** Native picker of Wikipedia articles, for a name with several. */
export class ArticlePicker extends SuggestModal<WikiChoice> {
    constructor(app: App, private name: string, private choices: WikiChoice[], private chosen: (choice: WikiChoice) => void) {super(app); this.setPlaceholder(`Which ${name}?`);}
    getSuggestions(query: string): WikiChoice[] {const q = query.trim().toLowerCase(); return [...this.choices.filter(c => `${c.title} ${c.description}`.toLowerCase().includes(q)), NONE];}
    renderSuggestion(choice: WikiChoice, el: HTMLElement): void {el.createDiv({text: choice.title || 'No Wikipedia article'}); if (choice.description) el.createDiv({cls: 'library-reference-pick-path', text: choice.description});}
    onChooseSuggestion(choice: WikiChoice): void {this.chosen(choice);}
}

const wikiDeps = (app: App): WikiDeps => ({app, notice: undoNotice, request: wikipediaRequest});
/** Only the reference header’s explicit Wikipedia action starts this request. */
export async function fillFromWikipedia(app: App, page: TFile, name: string, kind: ReferenceKind, path: string): Promise<void> {
    const deps = wikiDeps(app);
    const present = () => page.path === path && app.vault.getFileByPath(path) === page;
    const failed = (error?: unknown) => {if (present()) new Notice(refusalLine(error, 'Couldn’t reach Wikipedia'));};
    try {
        if (!present()) return;
        const expected = {path, text: await app.vault.read(page)};
        if (!present()) return;
        const save = async (summary: WikiSummary | null) => {
            if (!present()) return;
            if (!summary) {failed(); return;}
            const undo = await saveWikipedia(deps, page, summary, expected);
            if (present()) deps.notice(undo ? `Refreshed ${page.basename} from Wikipedia` : `${page.basename} is up to date`, undo ?? undefined);
        };
        const direct = await fetchSummary(deps.request, name);
        if (direct && plainMatch(name, kind, direct)) {await save(direct); return;}
        if (!present()) return;
        const choices = await searchArticles(deps.request, name);
        if (!present()) return;
        if (!choices.length) {failed(); return;}
        new ArticlePicker(app, name, choices, choice => {if (choice.title && present()) void fetchSummary(deps.request, choice.title).then(save).catch(failed);}).open();
    } catch (error) {failed(error);}
}

export function createReferenceNames(app: App, index?: Map<string, TFile | null>, sourcePath?: string): ReferenceNames {
    // One index belongs to this header's render and every handler it installs.
    const aliases = () => index ?? aliasIndex(app);
    const make = (name: string, kind: ReferenceKind) => {void createReferencePage({app, notice: undoNotice}, name, kind, sourcePath);};
    return {
        forHeader: path => createReferenceNames(app, aliasIndex(app), path),
        stater: () => {const current = aliases(); return name => {const {state} = resolveName(app, name, current, sourcePath); return state === 'ambiguous' ? 'missing' : state;};},
        resolver: () => {const current = aliases(); return name => {const found = resolveName(app, name, current, sourcePath); return found.state === 'page' ? {state: 'page', path: found.file.path, title: found.file.basename} : found.state === 'ambiguous' ? {state:'missing'} : found;};},
        tap: (name, source, anchor, event) => {
            const found = resolveName(app, name, aliases(), sourcePath);
            if (found.state === 'ambiguous') {new Notice(name.trim().startsWith('[[') ? 'Couldn’t find that linked note.' : 'Several pages match this name.'); return;}
            if (found.state === 'junk') return;
            if (found.state === 'page') {void app.workspace.getLeaf(event && Keymap.isModEvent(event) ? 'tab' : false).openFile(found.file); return;}
            const known = kindOfSource(source);
            if (known) {make(name, known); return;}
            const menu = new Menu();
            menu.addItem(i => i.setTitle(`Make a page for ${name}`).setDisabled(true));
            menu.addSeparator();
            menu.addItem(i => i.setTitle('Person').setIcon('user').onClick(() => make(name, 'person')));
            menu.addItem(i => i.setTitle('Company').setIcon('building-2').onClick(() => make(name, 'company')));
            menu.addItem(i => i.setTitle('Topic').setIcon('tag').onClick(() => make(name, 'topic')));
            menu.addSeparator();
            menu.addItem(i => i.setTitle('Same as another page…').setIcon('link').onClick(() => new PagePicker(app, name, page => {void addReferenceAlias({app, notice: undoNotice}, page, name).then(() => app.workspace.getLeaf(false).openFile(page)).catch(aliasFailed);}).open()));
            const r = anchor.getBoundingClientRect();
            menu.showAtPosition({x: r.left, y: r.bottom + 4}, anchor.ownerDocument);
        },
    };
}
