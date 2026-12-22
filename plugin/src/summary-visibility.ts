import {notASummary, summaryCalloutOf} from './note-callouts';

interface TextRange {from: number; to: number;}

/** Native Summary callouts stay editable while selected. Only an empty or recognized placeholder is hidden;
 * image/embed Markdown is meaningful content and therefore never matches the placeholder predicate. */
export function hiddenSummaryRange(text: string, selections: readonly TextRange[]): TextRange | null {
    const summary = summaryCalloutOf(text);
    if (!summary || !notASummary(summary.value)) return null;
    if (selections.some(selection => selection.to >= summary.start && selection.from <= summary.end)) return null;
    return {from: summary.start, to: summary.end};
}
