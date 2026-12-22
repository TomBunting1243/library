import {bodyLines, reviewHeadings} from './review-order';
import {tvGuideBoundaries} from './tv-guide-boundaries';
import {calendarDate} from './watch-dates';
import type {TvChange} from './tv-writer-core';

type Line = ReturnType<typeof bodyLines>[number];
type Episode = {
    number: number; heading: Line; title: string; caption: Line; token: string;
    image?: Line; still?: RegExpExecArray; timing: Line; date: string; runtime: string; synopsis: Line;
};
const image = /^> !\[\]\(https:\/\/image\.tmdb\.org\/t\/p\/(original|[wh][1-9]\d*)\/([A-Za-z0-9_-]+\.(?:jpg|png|webp))\)$/u;
const placeholder = new Set(['> No summary yet.', '> No description.']);
const emptyGuide = '_No episode data available yet._';

/** A guide starts at its heading, never at a later callout in the episode's Review. */
export function generatedGuideEpisodeAt(lines: Line[], index: number, legacyReminder = false): Episode | undefined {
    const heading = lines[index], match = /^### Episode ([1-9]\d*): (.+)$/u.exec(heading?.text ?? '');
    if (!match || !Number.isSafeInteger(Number(match[1]))) return;
    const number = Number(match[1]), title = match[2];
    if (title !== title.trim() || /\[\[|\*\*|<|>|\x60/u.test(title)) return;
    let i = index + 1;
    if (legacyReminder) {
        while (lines[i] && !lines[i].text.trim()) i++;
        const task = /^- \[ \] Add Review of \[\[[^\]\r\n|]+#Episode (\d+): ([^\]\r\n|]+)(?:\|[^\]\r\n]+)?\]\](?: 📅 \d{4}-\d{2}-\d{2})?$/u.exec(lines[i]?.text ?? '');
        if (task && task[1] === match[1] && task[2] === title) i++;
    }
    // The original season template included a numbered toolbar between the two titles.
    if (lines[i]?.text === '> [!note-toolbar|right] Ep ' + number) {
        i++;
        while (lines[i]?.text.startsWith('> - ')) i++;
    }
    while (lines[i] && !lines[i].text.trim()) i++;
    const caption = lines[i++], token = /^(> \[!(?:success|todo|done)\][-+]?) \*\*(.+)\*\*$/u.exec(caption?.text ?? '');
    if (!token || token[2] !== title) return;
    const photo = /^> !(?:\[.*\]\(.*\)|\[\[.+\]\])$/u.test(lines[i]?.text ?? '') ? lines[i++] : undefined;
    const timing = lines[i++], when = /^> \*(TBA|\d{4}-\d{2}-\d{2})( • \d+m)?\*$/u.exec(timing?.text ?? '');
    if (!when || (when[1] !== 'TBA' && calendarDate(when[1]) !== when[1])) return;
    if (lines[i]?.text === '>' || lines[i]?.text === '> ') i++;
    const synopsis = lines[i];
    if (!/^> \S/u.test(synopsis?.text ?? '') || lines.slice(index, i + 1).some(line => line.fenced)) return;
    return {number, heading, title, caption, token: token[1], image: photo, still: photo && image.exec(photo.text) || undefined,
        timing, date: when[1], runtime: when[2] ?? '', synopsis};
}

/** Only the generated plain section and the Library widget's Episode guide wrapper
 * have a known insertion point. Leave ambiguous layouts intact, including their headings. */
function guide(body: string) {
    let boundaries: ReturnType<typeof tvGuideBoundaries>;
    try {boundaries = tvGuideBoundaries(body);}
    catch {return;}
    const {inside, ends} = boundaries;
    const lines = bodyLines(body);
    for (const heading of reviewHeadings(body, false, 2, false, {standaloneDollar:true, standaloneDetailsClose:true})) {
        if (!inside(heading.at)) ends.add(heading.at);
    }
    const sections = lines.filter(line => !inside(line.at) && !line.fenced && /^ {0,3}##[ \t]+Episodes(?:[ \t]+#+)?[ \t]*$/iu.test(line.text));
    if (sections.length !== 1 || !/^## Episodes[ \t]*$/u.test(sections[0].text)) return;
    const start = lines.indexOf(sections[0]) + 1;
    let end = start;
    while (end < lines.length && !ends.has(lines[end].at) && (lines[end].fenced || !/^ {0,3}#{1,2}(?:[ \t]|$)/u.test(lines[end].text))) end++;
    if (end === lines.length && lines.at(-1)?.fenced && bodyLines(body + '\n\n').at(-1)?.fenced) return;
    const content = lines.slice(start, end);
    const visible = content.filter(line => !line.fenced && line.text.trim());
    let at = lines[end]?.at ?? body.length;
    const wrapped = /^<details(?: open)?>$/u.test(visible[0]?.text ?? '');
    if (wrapped) {
        if (visible[1]?.text !== '<summary>Episode guide</summary>' || visible.at(-1)?.text !== '</details>') return;
        at = visible.pop()!.at;
        visible.splice(0, 2);
    }
    // A literal can have blank lines and heading-shaped examples. Never infer its extent from a blank.
    const unsafe = (line: Line) => !inside(line.at) && !line.fenced && /<!--|-->|%%|\$\$|^ {0,3}<[a-z!?/]/iu.test(line.text);
    if (lines.slice(0, start).some(unsafe) || visible.some(unsafe)) return;
    const empty = visible.length === 1 && visible[0].text === emptyGuide ? visible[0] : undefined;
    const episodes = new Map<number, Episode>();
    if (!empty) {
        for (const [index, line] of content.entries()) {
            if (line.fenced || !/^ {0,3}###(?:[ \t]|$)/u.test(line.text)) continue;
            const episode = generatedGuideEpisodeAt(content, index);
            if (!episode || episodes.has(episode.number)) return;
            episodes.set(episode.number, episode);
        }
        if (!episodes.size || episodes.values().next().value?.heading !== visible[0]) return;
    }
    return {episodes, empty, at, nl: sections[0].after === sections[0].at + sections[0].text.length + 2 ? '\r\n' : '\n'};
}

/** Insert only generated fields. The rest of an incoming block can include controls or personal prose. */
function newEpisode(episode: Episode, nl: string) {
    return [episode.heading.text, '', episode.caption.text, ...(episode.still ? [episode.image!.text] : []),
        episode.timing.text, episode.synopsis.text, '>'].join(nl);
}

export function mergeGuideEpisodes(before: string, after: string, changes: TvChange[], path: string): string {
    const old = guide(before), fresh = guide(after);
    if (!old || !fresh) return before;
    const edits: {at: number; end: number; text: string}[] = [], additions: string[] = [];
    const replace = (line: Line, text: string) => {
        if (text !== line.text) edits.push({at: line.at, end: line.at + line.text.length, text});
    };
    for (const [number, next] of fresh.episodes) {
        const current = old.episodes.get(number);
        if (!current) {
            additions.push(newEpisode(next, old.nl));
            // This edits a reviewed season. New is reserved for separate files that Library does not add.
            changes.push({group: 'Changed', label: path.split('/').pop()!.replace(/\.md$/u, '') + ' · Episode ' + number + ' added · ' + next.title});
            continue;
        }
        const count = edits.length;
        replace(current.heading, next.heading.text);
        replace(current.caption, current.token + ' **' + next.title + '**');
        if (next.still) {
            if (current.still) replace(current.image!, '> ![](https://image.tmdb.org/t/p/' + current.still[1] + '/' + next.still[2] + ')');
            else if (current.image?.text === '> ![]()') replace(current.image, next.image!.text);
            else if (!current.image) edits.push({at: current.timing.at, end: current.timing.at, text: next.image!.text + old.nl});
        }
        const date = next.date === 'TBA' ? current.date : next.date;
        replace(current.timing, '> *' + date + (next.runtime || current.runtime) + '*');
        // There is no prior provider snapshot. Treat every non-placeholder synopsis as authored.
        if (placeholder.has(current.synopsis.text) && !placeholder.has(next.synopsis.text)) replace(current.synopsis, next.synopsis.text);
        if (edits.length !== count) changes.push({group: 'Changed', label: 'Episode ' + number + ' guide'});
    }
    if (additions.length) {
        const {nl, empty, at} = old, inserted = additions.join(nl + nl);
        if (empty) replace(empty, inserted);
        else {
            const head = before.slice(0, at);
            const lead = head.endsWith(nl + nl) ? '' : head.endsWith(nl) ? nl : nl + nl;
            const tail = at < before.length ? nl + nl : head.endsWith(nl) ? nl : '';
            edits.push({at, end: at, text: lead + inserted + tail});
        }
    }
    for (const number of old.episodes.keys()) if (!fresh.episodes.has(number)) changes.push({group: 'Removed on TMDB', label: 'Episode ' + number});
    let result = '', cursor = 0;
    for (const edit of edits.sort((a, b) => a.at - b.at || a.end - b.end)) {
        result += before.slice(cursor, edit.at) + edit.text;
        cursor = edit.end;
    }
    return result + before.slice(cursor);
}
