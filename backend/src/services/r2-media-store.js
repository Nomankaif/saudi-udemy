import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { ApiError } from "../utils/api-error.js";

let client;

function settings() {
  const bucket = process.env.R2_BUCKET_NAME;
  const endpoint = process.env.R2_ENDPOINT;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
    throw new ApiError(503, "R2 image storage is not configured");
  }
  return { bucket, endpoint, accessKeyId, secretAccessKey };
}

function s3() {
  if (!client) {
    const { endpoint, accessKeyId, secretAccessKey } = settings();
    client = new S3Client({
      region: "auto",
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
  }
  return client;
}

function keyIsValid(key) {
  return typeof key === "string" && /^(?:archive\/[a-f0-9]{24}\/)?[A-Za-z0-9_.-]+$/.test(key) && !key.includes("..");
}

export function isR2NotFound(error) {
  return ["NoSuchKey", "NotFound"].includes(error?.name) || error?.$metadata?.httpStatusCode === 404;
}

export async function putR2Object(key, buffer, contentType) {
  if (!keyIsValid(key)) throw new ApiError(400, "Invalid image key");
  const { bucket } = settings();
  await s3().send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: buffer,
    ContentType: contentType,
    CacheControl: "public, max-age=86400",
    IfNoneMatch: "*",
  }));
}

export async function getR2Object(key) {
  if (!keyIsValid(key)) throw new ApiError(400, "Invalid image key");
  const { bucket } = settings();
  const object = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!object.Body) throw new ApiError(502, "R2 image has no content");
  const buffer = Buffer.from(await object.Body.transformToByteArray());
  return { buffer, contentType: object.ContentType || "application/octet-stream" };
}
