import fs from "node:fs";
import path from "node:path";

export const storageRoot = path.resolve(process.cwd(), process.env.STORAGE_PATH || "../storage");
export const importDirectory = path.join(storageRoot, "imports");
export const mediaDirectory = path.join(storageRoot, "media");
export const importStorageBackend = process.env.STORAGE_BACKEND === "mongo" ? "mongo" : "local";
export const mediaStorageBackend = process.env.MEDIA_STORAGE_BACKEND || importStorageBackend;
export const mediaUsesMemory = mediaStorageBackend !== "local";

if (!["local", "mongo", "dual", "r2"].includes(mediaStorageBackend)) {
  throw new Error("MEDIA_STORAGE_BACKEND must be local, mongo, dual, or r2");
}

for (const directory of [
  ...(importStorageBackend === "local" ? [storageRoot, importDirectory] : []),
  ...(mediaStorageBackend === "local" ? [mediaDirectory] : []),
]) {
  fs.mkdirSync(directory, { recursive: true });
}

export function safeFileName(originalName) {
  const extension = path.extname(originalName).toLowerCase();
  const baseName = path.basename(originalName, extension).replace(/[^a-zA-Z0-9-_]/g, "-").slice(0, 70);
  return `${Date.now()}-${baseName}${extension}`;
}
