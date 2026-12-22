import type {TFile, Vault} from 'obsidian';

const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});

/** The caller checks file and folder identity around this read. */
export async function readScopedBookBytes(vault: Vault, file: TFile): Promise<string> {
    return decoder.decode(await vault.readBinary(file));
}
