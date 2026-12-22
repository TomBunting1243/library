import {reconcileMarkdownGrade} from './markdown-grade';
import type {App, TFile} from 'obsidian';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {ProductionEdits} from './production-edits';
import {gradedFields, gradeSnapshot, type GradeSnapshot} from './title-grade';

/** Retain the same collection and file across the read and exact replacement.
 * Scoped Books and TV children keep their dedicated publication protocols. */
export async function writeTitleGrade(app: App, edits: ProductionEdits, file: TFile, grade: string | undefined,
    label: string, shown?: string, expected: GradeSnapshot = gradeSnapshot(app, file),
    validate = ProductionEdits.forwardGuard(app, file)) {
    const expectedIdentity = {file, path: file.path};
    validate();
    const before = await app.vault.read(file);
    validate(before);
    const {fm, body} = splitMediaFrontmatter(before);
    const after = reconcileMarkdownGrade(app, before, preserveMediaFrontmatter(before, gradedFields(fm, expected, grade, shown), body), true);
    if (after === before) return;
    return edits.replace([{file, before, after, expectedIdentity, validate}], label);
}
