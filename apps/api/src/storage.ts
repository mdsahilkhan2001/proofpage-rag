import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { config } from "./config.ts";

// The only code that knows files are on a disk. Object storage would replace this file.

const filesDir = path.join(config.STORAGE_DIR, "files");
export const uploadDir = path.join(config.STORAGE_DIR, "incoming");
await mkdir(filesDir, { recursive: true });
await mkdir(uploadDir, { recursive: true });

// Keys are made here and never contain anything the user typed.
const KEY = /^[0-9a-f-]{36}\.pdf$/;

export function filePath(key: string): string {
  if (!KEY.test(key)) throw new Error("invalid storage key");
  return path.join(filesDir, key);
}

export async function storeUpload(tempPath: string): Promise<string> {
  const key = `${randomUUID()}.pdf`;
  await rename(tempPath, filePath(key));
  return key;
}

export const removeFile = (key: string) => rm(filePath(key), { force: true });
export const removeUpload = (tempPath: string) => rm(tempPath, { force: true });

export async function looksLikePdf(file: string): Promise<boolean> {
  const handle = await open(file);
  try {
    // The PDF format allows some bytes before the signature.
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(1024), 0, 1024, 0);
    return buffer.subarray(0, bytesRead).includes("%PDF-");
  } finally {
    await handle.close();
  }
}

export async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** Files older than an hour, for cleaning up after a crash between saving a file and its row. */
export async function oldFiles(): Promise<{ stored: string[]; uploads: string[] }> {
  const cutoff = Date.now() - 60 * 60_000;
  const old = async (dir: string) => {
    const out: string[] = [];
    for (const name of await readdir(dir)) {
      const info = await stat(path.join(dir, name)).catch(() => null);
      if (info && info.mtimeMs < cutoff) out.push(name);
    }
    return out;
  };
  return {
    stored: (await old(filesDir)).filter((name) => KEY.test(name)),
    uploads: (await old(uploadDir)).map((name) => path.join(uploadDir, name)),
  };
}
