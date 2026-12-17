// Browser-only decoding. Files are read from memory with Blob APIs and never sent anywhere.
import {
  HEADER_BYTES,
  ImportError,
  inspectHeader,
  type ImageFormat,
} from "../core/image-import";

export type ImportSource = "drop" | "picker" | "clipboard";
export type Loaded = {
  canvas: HTMLCanvasElement;
  name: string;
  format: ImageFormat;
  width: number;
  height: number;
  bytes: number;
  source: ImportSource;
};

export async function decodeImage(file: Blob, source: ImportSource): Promise<Loaded> {
  const name =
    "name" in file && typeof file.name === "string" && file.name
      ? file.name
      : source === "clipboard"
      ? "Pasted image"
      : "Image";
  try {
    const head = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
    const header = inspectHeader(file.size, head);
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new ImportError("decode", "The browser could not decode this image. It may be damaged.");
    }
    try {
      if (bitmap.width !== header.width || bitmap.height !== header.height)
        throw new ImportError("decode", "The decoded size does not match the file header.");
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new ImportError("decode", "Not enough memory to open this image.");
      ctx.drawImage(bitmap, 0, 0);
      return { canvas, name, bytes: file.size, source, ...header };
    } finally {
      bitmap.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "The image could not be opened.";
    const code = e instanceof ImportError ? e.code : "decode";
    throw new ImportError(code, `${name}: ${message}`);
  }
}

// Shrinking a canvas frees its backing store promptly (important on iOS Safari).
export function release(canvas?: HTMLCanvasElement) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}
