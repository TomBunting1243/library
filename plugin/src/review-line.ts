import {bindMovieReview} from './review-history';




import {MarkdownRenderChild, type App, type TFile} from 'obsidian';
import {displayDate} from './display-format';
import {GRADES} from './media-lens-schemas';

type FM = Record<string, unknown>;
const text = (v: unknown): string => typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
const names = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map(x => text(x).replace(/^\[\[(?:[^\]|]*\|)?([^\]]*)\]\]$/u, '$1').trim()).filter(Boolean);
const MEDIUM: Record<string, string> = {movie: 'movie', 'tv-show': 'tv', 'tv-season': 'tv', 'tv-episode': 'tv', book: 'book', game: 'game'};
const VERB: Record<string, string> = {movie: 'Watched', tv: 'Watched', book: 'Finished', game: 'Finished'};

export interface ReviewFacts {verb: string; date: string; where: string; grade: string; notes: string; rewatches: string[]; medium: string}

/** What the line says, from the properties (and the Rewatches table's dates, when the note has one). */
export function reviewFacts(fm: FM, kind: string, lines: readonly string[] = []): ReviewFacts | null {
    const medium = MEDIUM[kind];
    if (!medium) return null;
    const date = displayDate(text(fm['Date Completed'] ?? fm['Date Watched'] ?? fm['Date Finished']));
    const theater = names(fm.Theater).filter(n => n !== 'Plex');
    const where = medium === 'movie' ? (theater.join(', ') || (names(fm.Theater).includes('Plex') ? 'Plex' : '')) : '';
    const rawGrade = text(fm.Rating), grade = GRADES.includes(rawGrade) ? rawGrade : '';
    const notes = text(fm['Viewing Notes'] ?? fm['Viewing-Notes']);
    const rewatches: string[] = [];
    const at = lines.findIndex(l => /^#{2,3} Rewatches\s*$/u.test(l));
    if (at >= 0) for (const l of lines.slice(at + 1)) {
        if (/^#{1,3} /u.test(l)) break;
        const m = /^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*Rewatch\s*\|/u.exec(l);
        if (m) rewatches.push(displayDate(m[1]));
    }
    if (!date && !where && !grade && !notes && !rewatches.length) return null;
    return {verb: VERB[medium], date, where, grade, notes, rewatches, medium};
}

/** The grade's lens: every title in this medium with the same grade (Library search's lens language). */
export const gradeQuery = (medium: string, grade: string): string => `kind:${medium} grade:"${grade}"`;

export function renderReviewLine(host: HTMLElement, facts: ReviewFacts | null, openLens: (query: string) => void): void {
    host.empty();
    host.toggleClass('is-empty', !facts);
    if (!facts) return;
    const line = host.createDiv({cls: 'library-review-line'});
    const bits: string[] = [];
    if (facts.date) bits.push(`${facts.verb} ${facts.date}`);
    if (facts.where) bits.push(facts.where);
    for (const [i, bit] of bits.entries()) {if (i) line.append(' · '); line.append(bit);}
    if (facts.grade) {
        if (bits.length) line.append(' · ');
        const grade = line.createEl('button', {cls: 'library-review-grade', text: facts.grade.replace('-', '−'), attr: {type: 'button'}});
        grade.createSpan({cls: 'library-visually-hidden', text: ` · every ${facts.medium === 'tv' ? 'show' : facts.medium} graded ${facts.grade}`});
        grade.addEventListener('click', () => openLens(gradeQuery(facts.medium, facts.grade)));
    }
    if (facts.rewatches.length) line.createSpan({cls: 'library-review-rewatches', text: `${bits.length || facts.grade ? ' · ' : ''}rewatched ${facts.rewatches.join(', ')}`});
    if (!line.hasChildNodes()) line.remove();
    if (facts.notes) host.createEl('p', {cls: 'library-review-notes', text: facts.notes});
}

/** Mounts the line under a Review heading and keeps it in step with the note's properties. */
export function mountReviewLine(heading: HTMLElement, app: App, file: TFile, kind: string, lines: () => readonly string[], openLens: (query: string) => void, register: (child: MarkdownRenderChild) => void): void {
    if (heading.nextElementSibling?.classList.contains('library-review-host')) return;
    const host = createDiv({cls: 'library-review-host'});
    heading.after(host);
    const child = new MarkdownRenderChild(host);
    const facts = () => reviewFacts(app.metadataCache.getFileCache(file)?.frontmatter ?? {}, kind, lines());
    const draw = (value: ReviewFacts | null) => renderReviewLine(host, value, openLens);
    const paint = kind === 'movie' ? bindMovieReview(host, file, child, facts, draw) : () => draw(facts());
    if (kind !== 'movie') paint();
    child.registerEvent(app.metadataCache.on('changed', changed => {if (changed.path === file.path) paint();}));
    register(child);
}
