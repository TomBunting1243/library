import type {Menu} from 'obsidian';
import {clean, letterGrade, MEDIA_NOUNS} from './dashboard-media-core';
import type {Medium} from './media-lens-schemas';
import {showToast} from './undo-toast';




export interface CopySource {title: string; year: string; grade: string}
type ResolveCopy = () => readonly CopySource[] | undefined;
const YEAR = /^(?:18|19|20)\d{2}$/u;

/** One title's line, from its own frontmatter: Title (else the file name) without a trailing "(1995)", its year, its letter grade. */
export function copySource(fm: Record<string, unknown>, basename: string): CopySource {
    const cleanTitle = (value: unknown): string => clean(value).replace(/\s+/gu, ' ').replace(/\s*\((?:18|19|20)\d{2}\)$/u, '');
    const title = cleanTitle(fm.Title) || cleanTitle(basename);
    const year = [fm.Year, fm['Release Year'], fm['Publish Year'], fm['First Aired']].map(value => clean(value).slice(0, 4)).find(value => YEAR.test(value)) ?? '';
    const grade = typeof fm.Rating === 'string' ? letterGrade(fm.Rating) : '';
    return {title, year, grade};
}
export function listLine(source: CopySource, grades: boolean): string {
    return `${source.title}${source.year ? ` (${source.year})` : ''}${grades && source.grade ? ` · ${source.grade}` : ''}`;
}
export function listText(sources: readonly CopySource[], grades: boolean): string {
    return sources.filter(source => source.title).map(source => listLine(source, grades)).join('\n');
}
/** "12 movies", "1 show"; mixed or unknown media: "12 titles". */
export function countWords(mediums: readonly string[], count = mediums.length): string {
    const first = mediums[0] as Medium | undefined, singular = count === 1;
    const noun = first && Object.hasOwn(MEDIA_NOUNS, first) && mediums.every(medium => medium === first) ? MEDIA_NOUNS[first] : undefined;
    return `${count.toLocaleString()} ${noun?.[singular ? 0 : 1] ?? (singular ? 'title' : 'titles')}`;
}
/** Puts the list on the clipboard and answers in one toast. `what` is the counted noun ("12 movies").
 *  writeText is called before any await, inside the tap's user activation, which iOS requires. */
export function copyList(sources: readonly CopySource[], grades: boolean, what: string, doc: Document, resolve?: ResolveCopy): Promise<void> {
    // A retained menu and a toast retry must both validate the playlist inside the tap.
    const current = resolve ? resolve() : sources;
    if (!current) {
        showToast('Playlist changed · reopen the menu to copy', [], {doc});
        return Promise.resolve();
    }
    const text = listText(current, grades), graded = current.filter(source => source.title && source.grade).length;
    const clipboard = (doc.defaultView ?? window).navigator.clipboard;
    return clipboard.writeText(text).then(
        () => {showToast(grades ? `Copied ${what} · ${graded.toLocaleString()} graded` : `Copied ${what}`, [], {doc});},
        () => {showToast('Couldn’t copy · try again', [{text: 'Try again', run: () => copyList(sources, grades, what, doc, resolve)}], {doc});},
    );
}

/** Append the copy actions to an existing native menu. */
export function appendCopyMenu(menu: Menu, sources: readonly CopySource[], what: string, doc: Document, resolve?: ResolveCopy): void {
    menu.addSeparator();
    for (const grades of [false, true]) {
        menu.addItem(item => item.setTitle(grades ? 'Copy with grades' : 'Copy as list')
            .setIcon(grades ? 'clipboard-list' : 'copy').setDisabled(grades && !sources.some(source => source.grade))
            .onClick(() => { void copyList(sources, grades, what, doc, resolve); }));
    }
}
