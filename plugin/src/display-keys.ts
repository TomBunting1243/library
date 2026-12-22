


export const DISPLAY_KEYS: ReadonlySet<string> = new Set(['display_cover', 'display_banner']);
export const writeAliases = (aliases: readonly string[]): string[] => aliases.filter(alias => !DISPLAY_KEYS.has(alias));
