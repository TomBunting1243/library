/** First Full Document section only; all source sections remain untouched on disk. */
export function fullDocumentLink(text: string): string | undefined {
    const section = /^## Full Document\s*\r?\n([\s\S]*?)(?=^#{1,2}\s|$(?![\s\S]))/mu.exec(text)?.[1];
    if (!section) return undefined;
    return /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/u.exec(section)?.[1]
        ?? /\[[^\]]*\]\(([^\s)]+)\)/u.exec(section)?.[1]
        ?? /https?:\/\/[^\s<>]+/u.exec(section)?.[0];
}
