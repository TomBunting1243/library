import type {App, TFile} from 'obsidian';
import {gradeOffered} from './display-format';
import {validGrade} from './media-lens-schemas';

type Fields = Record<string, unknown>;
export type GradeSnapshot = Readonly<{Rating: unknown; rating: unknown; kind?: string}>;

/** Use raw properties. A resolved copy synthesizes Rating from rating. */
export function gradeSnapshot(app: App, file: TFile, kind?: string): GradeSnapshot {
    const {Rating, rating} = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    return {Rating, rating, kind};
}

export function titleGrade(fields: Fields): string {
    const value = Object.hasOwn(fields, 'Rating') ? fields.Rating : fields.rating;
    return validGrade(typeof value === 'string' ? value.replace(/−/gu, '-') : value);
}

export function checkGrade(fields: Fields, expected: GradeSnapshot, shown?: string): void {
    const status = fields.Status ?? fields.status;
    const value = typeof status === 'string' ? status.replace(/[*"]/gu, '').split('·')[0].trim() : '';
    if (expected.kind && shown === '' && !gradeOffered(expected.kind, value, '', fields))
        throw Error('This title is no longer ready to grade. Reopen the note.');
    if (!Object.is(fields.Rating, expected.Rating) || !Object.is(fields.rating, expected.rating)
        || (shown !== undefined && titleGrade(fields) !== shown))
        throw Error('The grade changed. Reopen the grade picker.');
}

export function gradedFields(fields: Fields, expected: GradeSnapshot, grade?: string, shown?: string): Fields {
    checkGrade(fields, expected, shown);
    const next = {...fields};
    if (grade !== undefined) {
        if (!grade || grade !== validGrade(grade)) throw Error('Unknown grade');
        if (!Object.hasOwn(fields, 'Rating') && Object.hasOwn(fields, 'rating')) next.rating = grade;
        else next.Rating = grade;
    } else {
        // A clear must not uncover a second grade or erase an imported score.
        if (!titleGrade(fields) || [fields.Rating, fields.rating].some(value =>
            value != null && value !== '' && !titleGrade({Rating: value}))) throw Error('Check the rating properties before clearing this grade.');
        delete next.Rating;
        delete next.rating;
    }
    return next;
}
