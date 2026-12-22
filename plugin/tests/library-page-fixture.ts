import {createMockApp} from './obsidian-mock';

/** Only page creation receipts use this byte reader. Other tests inject their own storage failures. */
export function createPageApp() {
    const mock = createMockApp();
    mock.addFile('Library/Library.md', '# Library\n\n```library\nview library-home\n```\n');
    mock.app.vault.readBinary = async file => {
        const text = mock.texts.get(file.path);
        if (text === undefined) throw new Error('Missing file');
        return new TextEncoder().encode(text).buffer;
    };
    return mock;
}
