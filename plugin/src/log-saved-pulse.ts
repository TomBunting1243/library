import {showSavedPulse} from './save-feedback';

/** Capture the originating Obsidian window before an asynchronous log save. */
export function logPulseFor(doc = typeof activeDocument === 'undefined' ? (typeof window === 'undefined' ? undefined : window.document) : activeDocument) {
    return () => {if (doc) showSavedPulse(doc, 'log');};
}
