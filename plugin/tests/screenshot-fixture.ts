import {vi} from 'vitest';

// Framing is checked by the writer. Synthetic tests supply the browser decoder separately.
export const screenshotBytes = () => Uint8Array.of(0xff, 0xd8, 0xff, 1, 0xff, 0xd9).buffer;

export function stubScreenshotDecoder() {
    vi.stubGlobal('URL', class extends URL {static createObjectURL = () => 'blob:fixture'; static revokeObjectURL = vi.fn();});
    vi.stubGlobal('Image', class {naturalWidth = 2; naturalHeight = 1; decode = async () => {};});
}
