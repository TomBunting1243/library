/** Read legacy Quick Notes; a user save retires only the owned YAML key in the same guarded write. */
import {QuickNoteConflictError} from './failure-notice';
import {inspectMarkdown} from './markdown-regions';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {AUTO_QUICK, quickNoteCallout, quickNoteCalloutOf, replaceQuickNoteCallout} from './note-callouts';
import {quickNoteRange} from './quick-note-range';

export function quickNoteSection(body: string, calloutAt?: number) {
    const range = quickNoteRange(body, calloutAt);
    if (!range) return null;
    const {start, end} = range;
    const value = body.slice(start, end).replace(/^\r?\n/u, '').replace(/(?:\r?\n)+$/u, '');
    return {start, end, value};
}

function checkCallout(value: string) {
    if (/^ {0,3}(?:> *)?\[![^\]]+\]/mu.test(value) || inspectMarkdown(value, () => {}).closing) {
        throw Error('Check the callout or comment markers in Quick note.');
    }
}

function location(body: string, fm: Record<string, unknown>) {
    const callout = quickNoteCalloutOf(body);
    const section = quickNoteSection(body, callout?.start);
    if (callout && (section || (callout.hasEmptyCopies && Object.hasOwn(fm, 'Quick Note')))) {
        throw Error('More than one Quick note section needs review.');
    }
    if (callout?.autoQuick && Object.hasOwn(fm, 'Quick Note') && body.slice(callout.start, callout.end) !== AUTO_QUICK) {
        throw Error('Both the Quick note callout and the Quick Note property need review.');
    }
    if (callout) checkCallout(callout.value);
    // Compare prose, ignoring only the container's blank lines and line endings.
    // Indentation and Markdown hard breaks distinguish otherwise similar drafts.
    const words = (value: string) => value.replace(/\r\n/gu, '\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/gu, '');
    const legacy = typeof fm['Quick Note'] === 'string' ? fm['Quick Note'] : '';
    const markdown = callout?.value ?? section?.value ?? '';
    if (legacy.trim() && markdown.trim() && words(legacy) !== words(markdown)) {
        throw new QuickNoteConflictError();
    }
    const useLegacy = !markdown.trim() && (legacy.trim() || callout?.autoQuick || (!callout && !section));
    return {callout, section, value: useLegacy ? legacy : markdown, inBody: !useLegacy};
}

export function readQuickNote(content: string): {value: string; section: boolean} {
    const {fm, body} = splitMediaFrontmatter(content);
    const {value, inBody} = location(body, fm);
    return {value, section: inBody};
}

export function writeQuickNote(content: string, value: string): string {
    const {fm, body} = splitMediaFrontmatter(content);
    const hasLegacy = Object.hasOwn(fm, 'Quick Note');
    if (hasLegacy && fm['Quick Note'] !== null && typeof fm['Quick Note'] !== 'string') {
        throw Error('The Quick Note property needs review. Only text or an empty value can be replaced.');
    }
    const {callout, section} = location(body, fm);
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    let nextBody = body;
    if (/^ {0,3}#{1,2}[ \t]+/mu.test(value)) throw Error('Use smaller headings within Quick note.');
    checkCallout(value);
    if (callout) {
        nextBody = value.trim() || callout.hidden || callout.hasEmptyCopies ? replaceQuickNoteCallout(body, callout, value, nl)
            : body.slice(0, callout.start) + body.slice(callout.end).replace(/^\r?\n/u, '');
    } else if (section) {
        // Preserve an existing section's empty lines exactly. Only an empty
        // section needs new spacing around the words.
        const raw = body.slice(section.start, section.end);
        const lead = /^(?:\r?\n)*/u.exec(raw)![0];
        const trail = /(?:\r?\n)*$/u.exec(raw.slice(lead.length))![0];
        const text = value.replace(/\r?\n/gu, nl);
        const replacement = raw.trim() && value ? lead + text + trail : nl + (value ? text + nl + nl : '');
        nextBody = body.slice(0, section.start) + replacement + body.slice(section.end);
        // Refuse a pasted divider, heading or unclosed block that would move the next section.
        if (quickNoteRange(nextBody)?.end !== section.start + replacement.length) {
            throw Error('Check the section breaks in your Quick note.');
        }
    } else if (value.trim()) {
        nextBody = quickNoteCallout(value, nl) + nl + nl + body;
    }
    // A closing delimiter at EOF needs a line break only when adding the first body.
    const source = !body && nextBody && !content.endsWith('\n') ? content + nl : content;
    return hasLegacy
        ? preserveMediaFrontmatter(source, {...fm, 'Quick Note': undefined}, nextBody)
        : source.slice(0, source.length - body.length) + nextBody;
}
