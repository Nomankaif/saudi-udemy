import "../config/env.js";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { getR2Object, isR2NotFound, putR2Object } from "../services/r2-media-store.js";

const copy = process.argv.includes("--copy");
const reportPath = process.env.R2_MIGRATION_REPORT
  ? path.resolve(process.env.R2_MIGRATION_REPORT)
  : fileURLToPath(new URL("../../../storage/r2-media-migration-report.json", import.meta.url));
const imagePath = /\/uploads\/media\/([A-Za-z0-9_.-]+)/g;
const contentTypes = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const hash = buffer => createHash("sha256").update(buffer).digest("hex");
const safeName = value => typeof value === "string" && /^[A-Za-z0-9_.-]+$/.test(value) && !value.includes("..");

function findReferences(value, collection, documentId, field, references) {
  if (typeof value === "string") {
    for (const match of value.matchAll(imagePath)) {
      const filename = match[1];
      const entry = references.get(filename) || { count: 0, locations: [] };
      entry.count += 1;
      if (entry.locations.length < 3) entry.locations.push({ collection, documentId, field });
      references.set(filename, entry);
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => findReferences(item, collection, documentId, `${field}[${index}]`, references));
  } else if (value && typeof value === "object" && !(value instanceof Date) && !(value instanceof mongoose.Types.ObjectId) && !Buffer.isBuffer(value) && !ArrayBuffer.isView(value) && !value._bsontype) {
    for (const [key, item] of Object.entries(value)) findReferences(item, collection, documentId, field ? `${field}.${key}` : key, references);
  }
}

async function scanReferences(db) {
  const references = new Map();
  const collections = await db.listCollections({}, { nameOnly: true }).toArray();
  for (const { name } of collections) {
    if (name.startsWith("system.") || ["media.files", "media.chunks", "imports.files", "imports.chunks"].includes(name)) continue;
    console.log(`Scanning references in ${name}...`);
    for await (const document of db.collection(name).find({})) {
      findReferences(document, name, String(document._id), "", references);
    }
  }
  return references;
}

async function sourceBytes(bucket, file) {
  const chunks = [];
  for await (const chunk of bucket.openDownloadStream(file._id)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function ensureR2Copy(key, buffer, contentType) {
  let existing;
  try { existing = await getR2Object(key); }
  catch (error) { if (!isR2NotFound(error)) throw error; }
  if (!existing) {
    try { await putR2Object(key, buffer, contentType); }
    catch (error) {
      if (error?.$metadata?.httpStatusCode !== 412) throw error;
    }
    existing = await getR2Object(key);
  }
  if (existing.buffer.length !== buffer.length || hash(existing.buffer) !== hash(buffer) || existing.contentType !== contentType) {
    throw new Error(`R2 object differs from GridFS: ${key}`);
  }
  return "verified";
}

const report = { mode: copy ? "copy" : "audit", startedAt: new Date().toISOString(), source: "MongoDB GridFS media", destination: "Cloudflare R2", files: [], missingReferences: [], duplicateFilenames: [], errors: [], completed: false };
let connected = false;
try {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  await mongoose.connect(process.env.MONGODB_URI);
  connected = true;
  const db = mongoose.connection.db;
  const references = await scanReferences(db);
  const files = await db.collection("media.files").find({}).sort({ filename: 1, uploadDate: -1, _id: -1 }).toArray();
  const knownNames = new Set(files.map(file => file.filename));
  report.missingReferences = [...references.entries()].filter(([name]) => !knownNames.has(name)).map(([filename, details]) => ({ filename, ...details }));
  const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: "media" });
  const seen = new Map();
  for (const file of files) {
    if (!safeName(file.filename)) {
      report.errors.push(`Invalid GridFS filename: ${String(file._id)}`);
      continue;
    }
    const filename = file.filename;
    const previous = seen.get(filename);
    const active = !previous;
    if (previous && previous.uploadDate?.getTime() === file.uploadDate?.getTime()) {
      report.errors.push(`Ambiguous same-time duplicate filename: ${filename}`);
    }
    if (active) seen.set(filename, file);
    else if (!report.duplicateFilenames.includes(filename)) report.duplicateFilenames.push(filename);
    const key = active ? filename : `archive/${String(file._id)}/${filename}`;
    const contentType = file.metadata?.contentType || contentTypes[path.extname(filename).toLowerCase()] || "application/octet-stream";
    const buffer = await sourceBytes(bucket, file);
    const entry = { sourceId: String(file._id), filename, key, active, referenced: references.get(filename)?.count || 0, size: buffer.length, contentType, sha256: hash(buffer), status: copy ? "pending" : "audited" };
    report.files.push(entry);
    if (buffer.length !== file.length) {
      entry.status = "failed";
      report.errors.push(`GridFS length mismatch: ${filename} (${String(file._id)})`);
    } else if (copy) {
      try { entry.status = await ensureR2Copy(key, buffer, contentType); }
      catch (error) {
        entry.status = "failed";
        report.errors.push(`${key}: ${error.message}`);
      }
    }
  }
  if (report.missingReferences.length) report.errors.push(`${report.missingReferences.length} referenced images are absent from GridFS`);
  report.completed = report.errors.length === 0 && (!copy || report.files.every(file => file.status === "verified"));
  console.log(`GridFS images: ${report.files.length}; referenced filenames: ${references.size}; missing references: ${report.missingReferences.length}; duplicate filenames: ${report.duplicateFilenames.length}`);
  if (copy) console.log(`R2 verified: ${report.files.filter(file => file.status === "verified").length}/${report.files.length}`);
} catch (error) {
  report.errors.push(error.message);
} finally {
  report.finishedAt = new Date().toISOString();
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  if (connected) await mongoose.disconnect();
  console.log(`Migration report: ${reportPath}`);
}
if (!report.completed) {
  console.error(`Migration ${copy ? "copy" : "audit"} failed: ${report.errors.join("; ")}`);
  process.exitCode = 1;
}
