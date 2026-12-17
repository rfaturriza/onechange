// Pure checks for local screenshot import. No DOM and no network access.
// Format is decided from file bytes, never from the name or reported MIME type.

export type ImageFormat = "png" | "webp";
export type ImageHeader = { format: ImageFormat; width: number; height: number };
export type ImportLimits = { maxBytes: number; maxPixels: number; maxSide: number };
export type ImportErrorCode =
  | "empty"
  | "bytes"
  | "type"
  | "header"
  | "pixels"
  | "side"
  | "mismatch"
  | "count"
  | "decode"
  | "busy"
  | "clipboard";

// Two decoded frames plus comparison buffers stay well under mobile canvas budgets.
export const LIMITS: ImportLimits = {
  maxBytes: 8 * 1024 * 1024,
  maxPixels: 6_000_000,
  maxSide: 6000,
};

// Enough bytes to read PNG IHDR and every WebP header variant.
export const HEADER_BYTES = 32;

export class ImportError extends Error {
  code: ImportErrorCode;
  constructor(code: ImportErrorCode, message: string) {
    super(message);
    this.name = "ImportError";
    this.code = code;
  }
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function ascii(b: Uint8Array, at: number, text: string) {
  for (let i = 0; i < text.length; i++)
    if (b[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

function need(b: Uint8Array, length: number) {
  if (b.length < length)
    throw new ImportError("header", "The image header is incomplete.");
}

export function sniffImage(bytes: Uint8Array): ImageHeader {
  let header: ImageHeader | undefined;
  if (PNG_SIGNATURE.every((v, i) => bytes[i] === v)) {
    need(bytes, 24);
    if (!ascii(bytes, 12, "IHDR"))
      throw new ImportError("header", "The PNG header is damaged.");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    header = { format: "png", width: view.getUint32(16), height: view.getUint32(20) };
  } else if (bytes.length >= 12 && ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) {
    need(bytes, 16);
    const b = bytes;
    if (ascii(b, 12, "VP8 ")) {
      need(b, 30);
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a)
        throw new ImportError("header", "The WebP header is damaged.");
      header = {
        format: "webp",
        width: (b[26] | (b[27] << 8)) & 0x3fff,
        height: (b[28] | (b[29] << 8)) & 0x3fff,
      };
    } else if (ascii(b, 12, "VP8L")) {
      need(b, 25);
      if (b[20] !== 0x2f)
        throw new ImportError("header", "The WebP header is damaged.");
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      header = {
        format: "webp",
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    } else if (ascii(b, 12, "VP8X")) {
      need(b, 30);
      header = {
        format: "webp",
        width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)),
        height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)),
      };
    } else {
      throw new ImportError("header", "This WebP variant is not supported.");
    }
  }
  if (!header)
    throw new ImportError("type", "Only PNG and WebP screenshots are supported.");
  if (header.width < 1 || header.height < 1)
    throw new ImportError("header", "The image reports zero width or height.");
  return header;
}

export function formatBytes(n: number, roundUp = false) {
  const round = (v: number) =>
    (roundUp ? Math.ceil(v * 10) / 10 : Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, "");
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return round(n / 1024) + " KB";
  return round(n / 1024 / 1024) + " MB";
}

export function checkFileSize(size: number, limits = LIMITS) {
  if (!Number.isSafeInteger(size) || size <= 0)
    throw new ImportError("empty", "The file is empty.");
  if (size > limits.maxBytes)
    throw new ImportError(
      "bytes",
      `The file is ${formatBytes(size, true)}. The limit is ${formatBytes(limits.maxBytes)} per image.`
    );
}

// Runs on header values before decoding, so oversized images never reach memory.
export function checkDimensions(width: number, height: number, limits = LIMITS) {
  if (Math.max(width, height) > limits.maxSide)
    throw new ImportError(
      "side",
      `The image is ${width} × ${height} px. Each side must be ${limits.maxSide} px or less.`
    );
  if (width * height > limits.maxPixels)
    throw new ImportError(
      "pixels",
      `The image has ${(width * height / 1e6).toFixed(1)} megapixels. The limit is ${limits.maxPixels / 1e6} MP.`
    );
}

type Size = { width: number; height: number };
export function checkPair(before: Size, after: Size) {
  if (before.width !== after.width || before.height !== after.height)
    throw new ImportError(
      "mismatch",
      `Size mismatch. Before is ${before.width} × ${before.height} px, after is ${after.width} × ${after.height} px. Capture both at the same window size and zoom.`
    );
}

export function checkCount(count: number) {
  if (count < 1)
    throw new ImportError("count", "No image files found. Drop or paste PNG or WebP files.");
  if (count > 2)
    throw new ImportError("count", `Received ${count} files. Import two at most: before, then after.`);
}

// Validates everything that can be known from size and header bytes.
export function inspectHeader(size: number, head: Uint8Array, limits = LIMITS) {
  checkFileSize(size, limits);
  const header = sniffImage(head);
  checkDimensions(header.width, header.height, limits);
  return header;
}
