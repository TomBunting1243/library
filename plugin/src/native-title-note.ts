import {MarkdownView, type App, type TFile} from 'obsidian';
import {splitMediaFrontmatter} from './media-frontmatter';
import {editorsAgree, UNSAVED_EDITOR} from './editor-write-guard';
import {ProductionEdits} from './production-edits';

const changed = () => new Error('The note changed. Reopen the title and try again.');
type Check = (source?: string) => void;

export function captureNativeTitle(app: App, file: TFile, checkTarget: Check, active = () => true) {
    return captureTitle(app, file, checkTarget, active, false);
}

/** A Game card can open its confirmation over the originating collection or Base. */
export function captureGameMove(app: App, file: TFile, checkTarget: Check, active: () => boolean) {
    return captureTitle(app, file, checkTarget, active, true);
}

async function captureTitle(app: App, file: TFile, checkTarget: Check, active: () => boolean, gameMove: boolean) {
    const foreground = gameMove ? app.workspace.getActiveFile() : file;
    const leaf = gameMove ? app.workspace.getMostRecentLeaf?.() : undefined;
    const foregroundView = leaf?.view, foregroundPath = foreground?.path;
    const {vault} = app, {path} = file, session = ProductionEdits.sessionGuard(app);
    if (/(?:^|\/)resume_session\.md$/iu.test(path)) throw changed();
    const view = app.workspace.getActiveViewOfType?.(MarkdownView);
    const mode = view?.getMode(), editor = foreground === file && mode === 'source' ? view?.editor : undefined;
    const editorText = (source: string) => source.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
    const alive = () => active() && session();
    const check = (source?: string) => {
        if (!alive() || app.vault !== vault || file.path !== path || vault.getFileByPath(path) !== file ||
            app.workspace.getActiveFile() !== foreground) throw changed();
        if (gameMove) {
            if (foreground?.path !== foregroundPath || app.workspace.getMostRecentLeaf?.() !== leaf || leaf?.view !== foregroundView) throw changed();
            if (source !== undefined && !editorsAgree(app, file, source)) throw new Error(UNSAVED_EDITOR);
        }
        if (view && (app.workspace.getActiveViewOfType(MarkdownView) !== view || view.getMode() !== mode)) throw changed();
        if (editor && (view?.editor !== editor || source !== undefined && editorText(editor.getValue()) !== editorText(source))) throw changed();
        checkTarget(source);
    };
    check();
    const before = await vault.adapter.read(path);
    check(before);
    if (before.includes('\uFFFD')) throw new Error('The note’s text encoding needs review.');
    const {fm, body} = splitMediaFrontmatter(before);
    const verify = async () => {
        check();
        if (await vault.adapter.read(path) !== before) throw changed();
        check(before);
    };
    const replace = async (edits: ProductionEdits, after: string, label: string, peers?: {check: () => void; verifyBytes: () => Promise<void>; verifyPublished: (after: string) => Promise<void>}, onVerifiedChange?: import('./log-saved-pulse').LogPulse) => {
        await verify();
        if (peers) await peers.verifyBytes();
        return edits.replace([{file, before, after, expectedIdentity: {path, file}, validate: source => {
            check(source);
            peers?.check();
        }}], label, undefined, {onVerifiedChange, exactText: true, guard: alive, verifyPublished: peers && (() => peers.verifyPublished(after)), preserveUnacknowledged: true});
    };
    return {path, before, fm, body, check, verify, replace};
}
export type NativeTitleNote = Awaited<ReturnType<typeof captureNativeTitle>>;
