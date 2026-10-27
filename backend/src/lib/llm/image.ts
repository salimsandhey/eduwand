import sharp, { type Metadata } from "sharp";
import type { ConverseContentBlock } from "./bedrock";

// Bedrock rejects images over 3.75 MB or 8000 px on a side, and phone photos
// routinely exceed both - anything large is downscaled to a JPEG first.
const MAX_BYTES = 3_500_000;
const MAX_SIDE = 2400;
const RESIZE_SIDE = 2000;

const FORMATS: Record<string, "png" | "jpeg" | "gif" | "webp"> = {
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  gif: "gif",
  webp: "webp",
};

function unreadableImageError(cause: unknown): Error {
  console.error("[image] could not decode image:", cause);
  return Object.assign(new Error("We couldn't read that photo. Please try a JPEG or PNG, or take the photo again."), { statusCode: 422 });
}

export async function imageBlockForClaude(buffer: Buffer, ext: string): Promise<ConverseContentBlock> {
  // New uploads are converted to JPEG on the way in; this covers HEIC files
  // saved before that, which sharp can't decode and Bedrock won't accept.
  if (ext.toLowerCase() === "heic") {
    try {
      const { default: convert } = await import("heic-convert");
      buffer = Buffer.from(await convert({ buffer, format: "JPEG", quality: 0.85 }));
      ext = "jpg";
    } catch (err) {
      throw unreadableImageError(err);
    }
  }
  const format = FORMATS[ext.toLowerCase()] ?? "jpeg";

  let meta: Metadata | null = null;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    // Unreadable metadata - send as-is and let the model call decide.
  }

  // A phone photo taken sideways is stored upright only through its EXIF tag, which the model ignores - it
  // would read the handwriting turned 90 degrees. Those go through the re-encode below, which applies it.
  const needsRotation = (meta?.orientation ?? 1) > 1;
  const tooBig = buffer.length > MAX_BYTES || needsRotation || (meta && Math.max(meta.width ?? 0, meta.height ?? 0) > MAX_SIDE);
  if (!tooBig) return { image: { format, source: { bytes: buffer.toString("base64") } } };

  let resized: Buffer;
  try {
    resized = await sharp(buffer)
      .rotate() // honour EXIF orientation before the metadata is dropped
      .resize({ width: RESIZE_SIDE, height: RESIZE_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch (err) {
    throw unreadableImageError(err);
  }
  return { image: { format: "jpeg", source: { bytes: resized.toString("base64") } } };
}
