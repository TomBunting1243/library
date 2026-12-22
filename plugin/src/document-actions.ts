import type {App,TFile} from 'obsidian';
import {DocumentIssue, type DocumentKind, type DocumentTemplate} from './document-defaults';
import {indexKind} from './document-template';
import {previewArrangement, type ArrangementBatch} from './document-apply';
import {arrangeExisting, compileDocument, describeArrangement} from './document-layout';
import {isScopedBookNote, isScopedBookPath} from './book-folder-scope';
import {isScopedMovieChild, isScopedMovieNote} from './movie-note-eligibility';
import {isScopedGameCreationCandidate, isScopedGameNote, scopedGameProviderId} from './game-note-eligibility';
import {consistentTvNumbers, isScopedTvPath, scopedTvLink} from './tv-import-scope';
import {tvIdentity, tvNoteKind} from './tv-schema';
import {isTrackingFrontmatter, matchesRetainedWriteKind} from './tracking-write-retired';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {SettingsEdit} from './settings-edit';
import {reconcileMarkdownGrade} from './markdown-grade';
import {splitMediaFrontmatter} from './media-frontmatter';
import {resolveMediaFolder} from './media-folders';
import type LibraryPlugin from './main';
import type {Medium} from './media-lens-schemas';
import {hubDefinition} from './library-nav';
import {isHubContent, isReservedHubPath} from './hub-ownership';
import {hubMarkdown} from './hub-markdown';

export async function saveTemplate(plugin: LibraryPlugin, kind: DocumentKind, body: string | null, expected: DocumentTemplate | undefined) {
    if (body !== null) exampleNote(kind,body,plugin.settings.markdownOnlyNewNotes);
    if (plugin.disposed || !plugin.runtimeReady) throw new DocumentIssue('Wait for Library to finish opening.');
    const next = body === null ? undefined : {version:1 as const,revision:(expected?.revision ?? 0) + 1,body};
    const change = new SettingsEdit(settings => {
        const current = settings.documentTemplates?.[kind];
        if (JSON.stringify(current) !== JSON.stringify(expected)) throw new DocumentIssue('The saved template changed. Reopen Note templates to see the latest version.');
        const templates = {...settings.documentTemplates};
        if (next) templates[kind] = next;
        else delete templates[kind];
        if (Object.keys(templates).length) settings.documentTemplates = templates;
        else delete settings.documentTemplates;
    });
    try {await change.save(plugin);}
    catch {throw new DocumentIssue('Library couldn’t confirm the save. Keep a copy of your changes and reopen Note templates to check.');}
    if (!change.confirmed || JSON.stringify(plugin.settings.documentTemplates?.[kind]) !== JSON.stringify(next)) {
        throw new DocumentIssue('Library couldn’t confirm the save. Keep a copy of your changes and reopen Note templates to check.');
    }
}

// A conflicting role spelling must not be hidden by a folder or provider ID.
const roleFields = new Set(['Type','type','Series','Show','Season','Episode','Episode Number','Code','jack_preview_of']);
const foldedRoles = new Set([...roleFields].map(key => key.toLowerCase()));
function ambiguousRole(fm: Record<string,unknown>) {
    return Object.keys(fm).some(key => !roleFields.has(key) && foldedRoles.has(key.trim().toLowerCase()));
}

// Discovery can infer a role from a filename or a field's presence. A batch
// write needs independent evidence in the note, with no contradictory role.
const tvRoles = new Map([['TV/Episode','tv-episode'],['TV/Season','tv-season'],['TV/Series','tv-show']]);
function ownsTitle(kind: DocumentKind, fm: Record<string,unknown>, path: string) {
    const tags = Array.isArray(fm.tags) ? fm.tags : typeof fm.tags === 'string' ? fm.tags.split(',') : [];
    const tagged = tags.flatMap(tag => typeof tag === 'string' ? tvRoles.get(tag.trim().replace(/^#/u,'')) ?? [] : []);
    if (tagged.some(role => role !== kind)) return false;
    const series = fm.Series === true || typeof fm.Series === 'string' && fm.Series.trim().toLowerCase() === 'true';
    if (!kind.startsWith('tv-')) {
        if (tvNoteKind(fm,path)) return false;
        if (kind !== 'game') return true;
        // Layout changes require a declared game type, even for older imported titles.
        return [fm.Type,fm.type].some(value => typeof value === 'string' && /^(?:game|video game)$/iu.test(value.trim()))
            || !!scopedGameProviderId(fm['IGDB ID']);
    }
    const identity = tvIdentity(fm,path);
    if (identity.kind !== kind) return false;
    if (kind === 'tv-show') return fm.Season === undefined && fm.Code === undefined && fm.Show === undefined;
    if (series || identity.seasonNumber === null) return false;
    const declared = [fm.Type,fm.type].some(value => typeof value === 'string' && !!value.trim());
    const linked = [fm.Show,fm.Series].some(value => !!scopedTvLink(value));
    if (!declared && !linked && !tagged.length) return false;
    if (kind === 'tv-season') return fm.Code === undefined && consistentTvNumbers(fm,path,identity.seasonNumber);
    return identity.episodeNumber !== null && identity.episodeNumber > 0 && !/\(Season \d+\)(?: \(Folio\))?\.md$/iu.test(path)
        && consistentTvNumbers(fm,path,identity.seasonNumber,identity.episodeNumber);
}

const mediumOf = (kind: DocumentKind) => kind.split('-')[0] as Medium;
function selection(plugin: LibraryPlugin, kind: DocumentKind) {
    const {app} = plugin;
    const medium = mediumOf(kind);
    if (indexKind(kind)) {
        const path = hubDefinition(medium).hubNote;
        return {active:() => !plugin.disposed && plugin.runtimeReady,
            accepts:(file:TFile, fm?:Record<string,unknown>) => file.path === path && !isTrackingFrontmatter(fm)};
    }
    const {selection,revision} = plugin.readMediaFolderRevision();
    const scope = resolveMediaFolder(app.vault,medium,selection);
    if (!('folder' in scope)) return;
    return {
        active:() => {
            if (plugin.disposed || !plugin.runtimeReady) return false;
            try {
                return plugin.readMediaFolderRevision().revision === revision && app.vault.getFolderByPath(scope.path) === scope.folder
                    && scope.folder.path === scope.path;
            } catch {return false;}
        },
        accepts(file: TFile, fm?:Record<string,unknown>) {
            if (!fm || ambiguousRole(fm) || isTrackingFrontmatter(fm) || isReservedHubPath(file.path) || isTrackingPath(file.path) || isResearchRunPath(file.path)
                || /(?:^|\/)resume_session\.md$/iu.test(file.path) || Object.hasOwn(fm,'jack_preview_of')) return false;
            if (!ownsTitle(kind,fm,file.path)) return false;
            if (kind === 'book') return isScopedBookPath(file.path,scope) && isScopedBookNote(fm) && matchesRetainedWriteKind(fm,kind);
            if (kind === 'movie') return isScopedMovieChild(file,scope) && isScopedMovieNote(fm,file.path) && matchesRetainedWriteKind(fm,kind);
            if (kind === 'game') return isScopedGameCreationCandidate(file,scope) && isScopedGameNote(fm,scope.path) && matchesRetainedWriteKind(fm,kind);
            return isScopedTvPath(scope.path,file.path,app.vault.configDir)
                && [fm.Type,fm.type].every(v => {
                    if (v == null) return true;
                    if (typeof v !== 'string') return false;
                    const declared = v.trim().toLowerCase();
                    return declared === 'tv' || declared === kind || 'tv-' + declared === kind;
                });
        },
    };
}

export function eligibleNotes(plugin: LibraryPlugin, kind: DocumentKind): TFile[] {
    const scope = selection(plugin,kind);
    if (!scope?.active()) return [];
    const {vault,metadataCache} = plugin.app;
    const hub = indexKind(kind) ? vault.getFileByPath(hubDefinition(mediumOf(kind)).hubNote) : null;
    return (indexKind(kind) ? hub ? [hub] : [] : vault.getMarkdownFiles())
        .filter(file => !/(?:^|\/)resume_session\.md$/iu.test(file.path)
            && scope.accepts(file,metadataCache.getFileCache(file)?.frontmatter))
        .sort((a,b) => a.path.localeCompare(b.path));
}

export async function planForNote(plugin: LibraryPlugin, kind: DocumentKind, file: TFile, body: string, alive: () => boolean, batch?: ArrangementBatch) {
    const scope = selection(plugin,kind);
    const changed = () => new DocumentIssue('The note type or folder changed. Choose the note again.');
    if (!scope?.active() || !alive() || !scope.accepts(file,plugin.app.metadataCache.getFileCache(file)?.frontmatter)) throw changed();
    let committed = false;
    const plan = await previewArrangement(plugin.app,file,before => {
        const validate = (content: string) => {
            if (indexKind(kind)) {
                if (!isHubContent(file.path,content)) throw new DocumentIssue('This note doesn’t match the selected Library index. Check its Markdown before applying the template.');
            } else if (!scope.accepts(file,splitMediaFrontmatter(content).fm)) throw changed();
        };
        validate(before);
        const after = arrangeExisting(kind,body,before);
        validate(after);
        return after;
    }, () => scope.active() && (committed || alive()), batch);
    return {...plan, ...describeArrangement(kind,body,plan.before,plan.after), async apply() {
        const undo = await plan.apply();
        committed = true;
        return undo;
    }};
}

export function exampleNote(kind: DocumentKind, body: string, plain = false, gradeExampleApp?: App) {
    if (indexKind(kind)) {
        const {statuses,key,hubNote} = hubDefinition(mediumOf(kind));
        const name = hubNote.split('/').pop()!.slice(0,-3);
        return compileDocument(kind,body,hubMarkdown(name,key,statuses),name);
    }
    const title = {movie:'Paper Moon', book:'The long way home', game:'Night garden',
        'tv-show':'The crossing','tv-season':'The crossing (Season 1)','tv-episode':'The crossing · S01E01'}[kind];
    const seed = ['---', 'Type: ' + (kind.startsWith('tv-') ? 'tv' : kind), 'Title: ' + title, ...(plain && gradeExampleApp ? ['Rating: B+'] : []),
        ...(kind === 'tv-show' ? ['Series: true'] : kind === 'tv-season' ? ['Show: The crossing','Season: 1'] :
            kind === 'tv-episode' ? ['Code: S01E01'] : []),'---','> [!quick-note] Quick note','> Recommended by a friend.','',
        '> [!summary]','> Two strangers meet on an overnight train.', '',
        ...(kind === 'game' ? ['## Playthroughs','','<!-- folio-game-history: begin -->','| # | Outcome | Started | Finished | Days | Hours | Grade |',
            '| --- | --- | --- | --- | --- | --- | --- |','<!-- folio-game-history: end -->',''] : [])].join('\n');
    const result = compileDocument(kind,body,seed,title,plain);
    if (plain && gradeExampleApp) result.content = reconcileMarkdownGrade(gradeExampleApp,result.content,result.content,true);
    return result;
}
