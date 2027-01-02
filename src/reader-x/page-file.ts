// A single compressed Desktop picture can stay in its socket frame. Its
// buffer moves to the decoder and back while the cache still accounts for
// the entire frame, including the header and any metadata.
export type PageFile = Blob | { data: Uint8Array<ArrayBuffer>; size: number; frameBytes: number; type: string };

export const fileCost = (file: PageFile | null) => !file ? 0 : file instanceof Blob ? file.size : file.frameBytes;
export const transferFile = (file: PageFile | null) => file && !(file instanceof Blob) ? [file.data.buffer] : [];
