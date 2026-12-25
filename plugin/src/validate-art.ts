/** Decode the actual response: a status page or a truncated image must never become chosen art. */
export async function validateArt(bytes: ArrayBuffer): Promise<void> {
    if (!bytes.byteLength) throw new Error('Library: empty art download');
    const image = new Image(), url = URL.createObjectURL(new Blob([bytes]));
    try {
        image.src = url;
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('Library: invalid art download');
    } finally {image.src = ''; URL.revokeObjectURL(url);}
}
