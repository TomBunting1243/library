import {listScope} from './markdown-list';
import {inspectMarkdown, visibleInlineRuns, type MarkdownRegions} from './markdown-regions';
import {bodyLines, reviewHeadings} from './review-order';
import {tvGuideBoundaries} from './tv-guide-boundaries';
import {generatedGuideEpisodeAt} from './tv-guide-episodes';

interface Line {text: string; at: number; after: number; hidden: boolean; literal: boolean}

interface EpisodeSection {
    number: number;
    title: string;
    after: number;
    end: number;
    lines: Line[];
    stops: Set<number>;
}

const episodeHeading = /^ {0,3}###[ \t]+Episode[ \t]+(\d+):[ \t]*(.*)$/u;
const reviewHeading = /^ {0,3}####[ \t]+Review(?:[ \t]+#+)?[ \t]*$/u;
const ratingLine = /^( {0,3}-[ \t]+\*\*Rating:\*\*[ \t]*)([A-F][+-]?)[ \t]*$/u;
const dateLine = /^ {0,3}-[ \t]+\*\*Date Watched:\*\*[ \t]*(\d{4}-\d{2}-\d{2})[ \t]*$/u;
const tvRegions = {standaloneDollar: true, standaloneDetailsClose: true};

/** Opening delimiters alone are not review prose, even when the scanner enters the region on the next line. */
function literalLine(text: string) {
    return /^(?: {4}| {0,3}\t| {0,3}(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*(?:\x60{3,}|~{3,}))/u.test(text)
        || (/^ {0,3}(?:<|%%|\$\$)/u.test(text) && !visibleInlineRuns(text).some(run => run.trim()));
}

/** Only a generated guide wrapper can expose its direct Markdown to the episode parser. */
function guideWrapperAt(body: string, headings: ReturnType<typeof reviewHeadings>) {
    const guides = headings.filter(heading => heading.level === 2 && heading.title === 'Episodes');
    if (guides.length !== 1) return;
    const guide = guides[0], lines = bodyLines(body.slice(guide.after, guide.end));
    let i = 0;
    const blanks = () => {while (lines[i] && !lines[i].text.trim()) i++;};
    blanks();
    // The generated tile widget is the only allowed content before the wrapper.
    if (/^\x60{3}library$/u.test(lines[i]?.text ?? '') && lines[i + 1]?.text === 'view tv-episodes'
        && /^\x60{3}$/u.test(lines[i + 2]?.text ?? '')) {i += 3; blanks();}
    const open = lines[i];
    if (!open || !/^<details(?: open)?>[ \t]*$/u.test(open.text)) return;
    i++; blanks();
    if (lines[i]?.text === '<summary>Episode guide</summary>') {i++; blanks();}
    else if (!/^<details>[ \t]*$/u.test(open.text)) return;
    // Old guides may omit the summary, but their first generated episode
    // still starts with its provider preamble. A heading alone is not proof.
    if (generatedGuideEpisodeAt(lines, i, true)) return guide.after + open.at;
}

/** Use the same Markdown regions for the displayed grade and the writer's exact source offsets. */
export function tvEpisodeSections(body: string, strict = false): EpisodeSection[] {
    let boundaries: ReturnType<typeof tvGuideBoundaries>;
    try {boundaries = tvGuideBoundaries(body);}
    catch (error) {if (strict) throw error; return [];}
    const {inside, ends} = boundaries;
    const plain = reviewHeadings(body, false, 4, false, tvRegions).filter(h => !inside(h.at));
    const opening = guideWrapperAt(body, plain);
    let guideClose: number | undefined;
    const regions: MarkdownRegions = {...tvRegions, transparentDetailsAt: opening, onTransparentDetailsClose: at => { guideClose = at; }};
    const headings = opening === undefined && !strict ? plain : reviewHeadings(body, false, 4, strict, regions);
    const levels = new Map(headings.filter(h => !inside(h.at)).map(h => [h.at, h.level]));
    for (const at of ends) levels.set(at, 0);
    const stops = new Set(levels.keys());
    const physical: ReturnType<typeof bodyLines> = [];
    inspectMarkdown(body, (text, at, hidden) => {
        const after = Math.min(body.length, at + text.length + (body[at + text.length] === '\r' ? 2 : 1));
        physical.push({text, at, after, fenced: hidden});
    }, regions);

    const episodes: EpisodeSection[] = [];
    let current: EpisodeSection | undefined;
    for (const [i, line] of physical.entries()) {
        const {text, at, after, fenced: hidden} = line;
        const level = levels.get(at);
        const heading = level === 3 && episodeHeading.exec(text);
        if ((level !== undefined && level <= 3) || at === guideClose) {
            if (current) current.end = at;
            current = undefined;
            const wrapped = opening !== undefined && at > opening && (guideClose === undefined || at < guideClose);
            // A fence-shaped line inside math must not mask a later episode's
            // preamble. Use the same protected lines that supplied its heading.
            if (heading && (!wrapped || guideClose !== undefined && generatedGuideEpisodeAt(physical, i, true))) {
                current = {number: Number(heading[1]), title: heading[2].replace(/[ \t]+#+[ \t]*$/u, ''),
                    after, end: body.length, lines: [], stops};
                episodes.push(current);
            }
        } else current?.lines.push({text, at, after, hidden, literal: hidden || literalLine(text)});
    }
    return episodes;
}

export function tvInlineReview({lines, end, stops}: EpisodeSection) {
    const headings = lines.filter(line => reviewHeading.test(line.text));
    const real = headings.filter(line => stops.has(line.at));
    const heading = real[0];
    const at = heading ? lines.indexOf(heading) + 1 : lines.length;
    const stop = lines.findIndex((line, index) => index >= at && stops.has(line.at));
    const source = lines.slice(at, stop < 0 ? undefined : stop);
    const prose = source.filter(line => !line.literal);
    const scope = listScope();
    const rows = source.filter(line => {
        if (line.hidden || !line.text.trim()) return false;
        // The opening fence may also be a list marker. It owns indentation
        // after the fence closes, but is never a rating or date row itself.
        const position = scope(line.text);
        return !line.literal && position !== 'nested';
    });
    const grades = rows.flatMap(line => {
        const grade = ratingLine.exec(line.text);
        return grade ? [{line, start: line.at + grade[1].length, value: grade[2]}] : [];
    });
    const dates = rows.flatMap(line => {
        const date = dateLine.exec(line.text);
        return date ? [{line, value: date[1]}] : [];
    });
    const markers = rows.flatMap(line => visibleInlineRuns(line.text)).reduce((count, run) => count + (run.match(/\*\*Rating:\*\*/gu)?.length ?? 0), 0);
    return {heading, prose, rows, end: lines[stop]?.at ?? end, grade: grades[0], date: dates.length === 1 ? dates[0] : undefined,
        ambiguous: real.length > 1 || (!heading && headings.length > 0) || grades.length > 1 || markers !== grades.length};
}


/** Both migration paths and the inline editor share the same exact owner. */
export function editInlineReview(body: string, n: number, block?: string) {
    const sections = tvEpisodeSections(body, true).filter(section => section.number === n);
    const section = sections[0];
    if (!section) {
        if (block === undefined) return body;
        throw new Error(`Library: Episode ${n} isn’t listed in this season`);
    }
    const {heading, end, ambiguous} = tvInlineReview(section);
    if (sections.length !== 1 || (ambiguous && (heading || block !== undefined))) throw new Error('Library: episode review needs review');
    if (block === undefined) {
        // A bare heading has no episode facts to transfer. Keep it and its original spacing.
        if (!heading || !body.slice(heading.after, end).trim()) return body;
        return body.slice(0, heading.at) + body.slice(end);
    }
    const nl = body.includes('\r\n') ? '\r\n' : '\n';
    if (heading) {
        const tail = /(?:\r?\n)*$/u.exec(body.slice(heading.after, end))![0];
        return body.slice(0, heading.at) + block + (tail || (end < body.length ? nl + nl : '')) + body.slice(end);
    }
    let kept = body.slice(section.after, section.end);
    const button = /^```meta-bind-button\r?\nlabel: Rate & Review\r?\nid: BTN-EP-\d+-\d+\r?\n[\s\S]*?^```[ \t]*\r?\n?/mu.exec(kept);
    if (button) {
        inspectMarkdown(kept, (_, at, hidden) => {
            if (at === button.index && !hidden) kept = kept.slice(0, at) + kept.slice(at + button[0].length);
        }, tvRegions);
    }
    return body.slice(0, section.after) + kept.replace(/(?:\r?\n)*$/u, '') + nl + (kept.trim() ? nl : '') + block + nl + nl + body.slice(section.end);
}
