import type {App} from 'obsidian';
import {initialFinishDate, validReleaseDay} from './finish-date-default';
import {resolveProperty} from './props';
import {tvSeasonIsComplete} from './tv-model';
import {currentDates, tvDateKeys, type DatedKind} from './tv-season-review';

/** A saved note owns its dates. Search metadata is only authoritative for a new show. */
export function tvFinishDates(app: App, today: string, kind: DatedKind, fm?: Record<string, unknown>, aired?: unknown) {
    const fields = fm ?? {};
    const {finished} = currentDates(kind, fields);
    const release = resolveProperty(fields, kind === 'tv-show' ? 'First Aired' : 'Date Aired');
    const day = fm ? release.value : aired;
    const populated = (key: string) => fields[key] != null && fields[key] !== '';
    const saved = tvSeasonIsComplete(fields) || tvDateKeys(kind, 'finished').some(populated)
        || resolveProperty(fields, 'Date Completed').present.some(populated);
    const releaseDate = !saved && validReleaseDay(day, today)
        && (fields.release_date_precision == null || fields.release_date_precision === 'day')
        && release.present.every(key => fields[key] === day)
        && tvDateKeys(kind, 'started').filter(populated).every(key => validReleaseDay(fields[key], day))
        ? day : undefined;
    return {date: initialFinishDate(app, today, releaseDate), releaseDate, finished};
}
