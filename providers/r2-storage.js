const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const account = process.env.R2_ACCOUNT_ID;
const accessKey = process.env.R2_ACCESS_KEY_ID;
const secretKey = process.env.R2_SECRET_ACCESS_KEY;
const bucket = process.env.R2_BUCKET_NAME;

const configured = !!(account && accessKey && secretKey && bucket);

const client = configured
  ? new S3Client({
      region: "auto",
      endpoint: `https://${account}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: secretKey
      }
    })
  : null;

async function uploadImage(key, buffer, mimeType) {
  if (!configured) throw new Error("Private image storage is not configured.");
  if (!Buffer.isBuffer(buffer)) throw new Error("Invalid image data.");
  if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
    throw new Error("Unsupported image format.");
  }

  await client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: buffer,
    ContentType: mimeType,
    CacheControl: "private, max-age=300"
  }));

  return key;
}

async function getImageUrl(key) {
  if (!configured) throw new Error("Private image storage is not configured.");

  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: 300 }
  );
}

async function deleteImage(key) {
  if (!configured) throw new Error("Private image storage is not configured.");
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

module.exports = {
  configured,
  uploadImage,
  getImageUrl,
  deleteImage
};
