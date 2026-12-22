



const BOM = '﻿';

/** The text without a leading byte-order mark. */
export const withoutBom = (text: string): string => text.startsWith(BOM) ? text.slice(BOM.length) : text;

/** True when the two texts are the same note, whichever of them came with its byte-order mark. */
export const sameNoteText = (a: string, b: string): boolean => withoutBom(a) === withoutBom(b);

/** What to write in place of `current`: `next`, with the mark `current` has on disk kept. Never adds a second one. */
export const keepBom = (current: string, next: string): string => current.startsWith(BOM) && !next.startsWith(BOM) ? BOM + next : next;
