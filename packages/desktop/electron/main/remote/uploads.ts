import { createWriteStream, mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const UPLOAD_DIR_PREFIX = "praxis-upload-";
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

/** Stream a request body to its own temp directory and return the file path. */
export async function saveUpload(req: IncomingMessage, filename: string): Promise<string> {
  const safeName = path.basename(filename).replace(/[/\\?%*:|"<>]/g, "_") || "upload";
  const dir = mkdtempSync(path.join(tmpdir(), UPLOAD_DIR_PREFIX));
  const filePath = path.join(dir, safeName);
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) done(new Error("File is larger than 200 MB"));
      else done(null, chunk);
    },
  });
  try {
    await pipeline(req, limit, createWriteStream(filePath));
    return filePath;
  } catch (err) {
    removeUpload(filePath);
    throw err;
  }
}

/** Delete an upload's temp directory. Paths outside one are left alone. */
export function removeUpload(filePath: string): void {
  const dir = path.dirname(filePath);
  if (path.dirname(dir) !== path.resolve(tmpdir())) return;
  if (!path.basename(dir).startsWith(UPLOAD_DIR_PREFIX)) return;
  rmSync(dir, { recursive: true, force: true });
}
