import type {Toast} from './undo-toast';
export type LogPulse = (receipt?: Toast) => void;

/** Capture the initiating Obsidian window, then decorate only the exact success receipt. */
export function logPulseFor(doc = typeof activeDocument === 'undefined' ? (typeof window === 'undefined' ? undefined : window.document) : activeDocument): LogPulse {
    return receipt => {if (doc) receipt?.pulseSaved?.('log', doc);};
}
