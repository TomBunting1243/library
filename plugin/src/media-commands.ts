import {TFile} from 'obsidian';
import type {App} from 'obsidian';
import type {TemplaterCompat} from './templater-compat';
import {canonicalNotePath, commandContext, guardCommandApp} from './command-context';
import {displayStatus} from './display-format';
export type MediaCommandDefinition = {
    id: string; name: string; kind: 'add'|'preview'; medium?: 'movie'|'tv'|'book'|'game'; targetStatus?: 'Watching'|'Index'|'Queue'|'Backlog'|'Completed'; target?: 'preview';
};
export const MEDIA_COMMANDS: readonly Readonly<MediaCommandDefinition>[] = Object.freeze([
    {id: 'add-media', name: 'Add media', kind: 'add'},
    {id: 'add-movie', name: 'Add movie', kind: 'add', medium: 'movie'},
    ...(['Queue','Backlog','Index','Completed'] as const).map(targetStatus => ({id: 'add-movie-to-' + targetStatus.toLowerCase(), name: 'Add movie to ' + displayStatus(targetStatus, 'movie'), kind: 'add' as const, medium: 'movie' as const, targetStatus})),
    {id: 'add-tv', name: 'Add TV', kind: 'add', medium: 'tv'},
    ...(['Watching','Queue','Backlog','Index','Completed'] as const).map(targetStatus => ({
        id: 'add-show-to-' + targetStatus.toLowerCase(), name: 'Add show to ' + displayStatus(targetStatus),
        kind: 'add' as const, medium: 'tv' as const, targetStatus,
    })),
    {id: 'add-book', name: 'Add book', kind: 'add', medium: 'book'},
    {id: 'add-game', name: 'Add game', kind: 'add', medium: 'game'},
].map(definition => Object.freeze(definition)) as MediaCommandDefinition[]);
/** An isolated preview host must supply its own preview handler. The standalone plugin does not. */
const WITH_PREVIEWS: typeof MEDIA_COMMANDS = Object.freeze([
    ...MEDIA_COMMANDS,
    Object.freeze({id: 'add-movie-preview', name: 'Add movie preview', kind: 'add', medium: 'movie', target: 'preview'} as const),
    Object.freeze({id: 'preview-this-note-in-folio-style', name: 'Preview this note in Folio style', kind: 'preview'} as const),
]);
export interface CommandRunOptions {targetFilePath?: string;}
export interface MediaCommandControllerOptions {
    app: App; compat: Pick<TemplaterCompat, 'create'>; ready: () => Promise<boolean>;
    preview?: (target: TFile, app: App) => unknown;
    canPreview?: (target: TFile | null) => boolean;
}
/** Native dispatch only: template parsing and editor insertion are never used. */
export class MediaCommandController {
    readonly definitions: typeof MEDIA_COMMANDS;
    private disposed = false;
    private pending = false;
    constructor(private readonly options: MediaCommandControllerOptions) {
        this.definitions = options.preview ? WITH_PREVIEWS : MEDIA_COMMANDS;
    }
    dispose(): void { this.disposed = true; }
    private definition(id: string): Readonly<MediaCommandDefinition> {
        const bare = typeof id === 'string' && id.startsWith('jack-library:') ? id.slice('jack-library:'.length) : id;
        const found = this.definitions.find(command => command.id === bare);
        if (!found) throw new Error('Library: unknown media command.');
        return found;
    }
    private target(options: CommandRunOptions): TFile | null {
        if (!options || typeof options !== 'object') throw new Error('Library: invalid command context.');
        if (!Object.hasOwn(options, 'targetFilePath')) return this.options.app.workspace.getActiveFile();
        const path = options.targetFilePath;
        if (!canonicalNotePath(path) || !path.toLowerCase().endsWith('.md')) throw new Error('Library: explicit command target must be a canonical Markdown vault path.');
        const file = this.options.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || file.path !== path) throw new Error('Library: explicit command target is missing.');
        return file;
    }
    private previewAllowed(target: TFile | null): target is TFile {
        return target instanceof TFile && target.extension.toLowerCase() === 'md' && (this.options.canPreview?.(target) ?? true);
    }
    canRun(id: string, options: CommandRunOptions = {}): boolean {
        if (this.disposed || this.pending) return false;
        try { const command = this.definition(id), target = this.target(options); return command.kind !== 'preview' || this.previewAllowed(target); }
        catch { return false; }
    }
    async run(id: string, options: CommandRunOptions = {}): Promise<void> {
        if (this.disposed) throw new Error('Library: media commands are disposed.');
        if (this.pending) throw new Error('Library: a media command is already pending.');
        const command = this.definition(id), target = this.target(options), path = target?.path;
        if (command.kind === 'preview' && !this.previewAllowed(target)) throw new Error('Library: this note cannot be previewed.');
        this.pending = true;
        try {
            if (!await this.options.ready() || this.disposed) throw new Error('Library: runtime is not ready.');
            const checkOwner = () => {
                if (this.disposed) throw new Error('Library: media commands are disposed.');
                if (target && (target.path !== path || this.options.app.vault.getAbstractFileByPath(path) !== target)) throw new Error('Library: command target changed while loading. Retry.');
            };
            checkOwner();
            const available = () => !this.disposed;
            if (command.kind === 'preview') {
                if (!this.options.preview || !this.previewAllowed(target)) throw new Error('Library: this note cannot be previewed.');
                await this.options.preview(target, guardCommandApp(this.options.app, available));
            } else {
                const tp = commandContext(await this.options.compat.create('mediaAddLens', target), available);
                checkOwner();
                const entry = tp.user.mediaAddLens;
                if (typeof entry !== 'function') throw new Error('Library: tp.user.mediaAddLens is not a callable script.');
                const addOptions: {medium?: MediaCommandDefinition['medium']; targetStatus?: MediaCommandDefinition['targetStatus']; target?: 'preview'} = {};
                if (command.medium) addOptions.medium = command.medium;
                if (command.targetStatus) addOptions.targetStatus = command.targetStatus;
                if (command.target) addOptions.target = command.target;
                await entry(tp, addOptions);
            }
        } finally { this.pending = false; }
    }
}
