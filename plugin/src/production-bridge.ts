


import type {TFile} from 'obsidian';
import type {HeaderActions} from './page-header';
export interface ProductionBridge {

    covers(kind: string, path?: string): boolean;
    /** The header's actions for a production note: same signatures, production routes. */
    actions(preview: HeaderActions, file?: TFile): HeaderActions;
}
