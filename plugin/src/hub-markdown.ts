import {defaultShelf, hubBlock} from './document-hub';
import type {Medium} from './media-lens-schemas';

const fence = (view: string) => `\`\`\`library\nview ${view}\n\`\`\``;

export function hubStatusSection(medium: Medium, heading: string, status: string): string {
    return `## ${heading}\n\n` + fence(`media-lens ${JSON.stringify({medium, hubStatus: status})}`);
}

export function hubMarkdown(name: string, medium: Medium | undefined, statuses: ReadonlyArray<{heading: string; status: string}>, includeWishlist = false): string {
    const blocks = [`# ${name}`, medium ? hubBlock(medium, defaultShelf(medium)) : fence('library-home')];
    if (medium) {
        for (const {heading, status} of statuses) {
            if (status === 'Wishlist' && !includeWishlist) continue;
            blocks.push(hubStatusSection(medium,heading,status));
        }
        blocks.push('## Lenses', fence(`media-library-lens ${JSON.stringify({medium})}`));
    }
    return blocks.join('\n\n') + '\n';
}
