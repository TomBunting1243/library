import {Component, Notice, type App, type Menu, type Plugin, type TFile} from 'obsidian';
import type {createApi} from './api';

export const TV_COMMANDS:ReadonlyArray<{id:string;name:string;kinds:string[]}>=[{id:'log-next',name:'Log next episode…',kinds:[]},{id:'dates',name:'Edit TV dates…',kinds:[]},{id:'continue',name:'Continue watching',kinds:['tv-show']},{id:'review-next',name:'Review next episode',kinds:['tv-show']},{id:'review',name:'Review episode',kinds:['tv-episode']},{id:'watched',name:'Mark episode watched',kinds:['tv-episode']},{id:'unwatched',name:'Mark episode unwatched',kinds:['tv-episode']},{id:'season-watched',name:'Mark season watched…',kinds:['tv-season']},{id:'season-abandoned',name:'Mark season abandoned',kinds:['tv-season']},{id:'cycle',name:'Cycle TV status',kinds:['tv-show']},{id:'update-series',name:'Update series',kinds:['tv-show']},{id:'update-season',name:'Update season',kinds:['tv-season']}];

/** Preserve the command IDs and hotkeys. Only a current production action can claim one. */
export class TvController extends Component {
    private disposed = false;
    constructor(private app: App, _api: ReturnType<typeof createApi>['api'], _ready: () => Promise<boolean>,
        private productionLogging?: (file: TFile, action: string) => (() => Promise<unknown>) | null) {
        super();
        this.register(() => {this.disposed = true;});
    }

    registerCommands(plugin: Plugin): void {
        for (const {id, name} of TV_COMMANDS) plugin.addCommand({
            id: 'tv-' + id, name,
            checkCallback: checking => {
                const file = this.app.workspace.getActiveFile();
                if (!file || this.disposed) return false;
                const run = this.productionLogging?.(file, id);
                if (!run) return false;
                if (!checking) void run().catch(() => {new Notice('Couldn’t update this show. Review the note and try again.');});
                return true;
            }
        });
    }

    // Older editor callers still ask for the preview menu and status writer.
    menu(_menu: Menu, _file: TFile): boolean {return false;}
    updateMenu(_menu: Menu, _file: TFile): void {}
    setStatus(_file: TFile, _status: string): Promise<void> {
        return Promise.reject(new Error('This older Library block is unavailable.'));
    }
}
