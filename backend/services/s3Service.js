const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3');
const { UPLOAD_ROOT } = require('../middleware/upload');

const S3_BUCKET = process.env.S3_BUCKET || 'sbm-erp-system';
const AWS_REGION = process.env.AWS_REGION || 'ap-south-1';

const S3_FOLDERS = {
  density: 'density-entry-image',
  labour: 'labour-entry-image',
  pipe: 'pipe-entry-image',
  eb: 'eb',
  heap: 'heap',
};

const ALLOWED_PREFIXES = Object.values(S3_FOLDERS).map((f) => `${f}/`);

let cachedClient = null;
function getS3Client() {
  if (!cachedClient) {
    const opts = { region: AWS_REGION };
    if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
      opts.credentials = {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      };
    }
    cachedClient = new S3Client(opts);
  }
  return cachedClient;
}

function isS3Configured() {
  return Boolean(S3_BUCKET);
}

function resolveS3Folder(folder = 'density') {
  const f = String(folder || '').trim().toLowerCase();
  if (S3_FOLDERS[f]) return S3_FOLDERS[f];
  if (Object.values(S3_FOLDERS).includes(f)) return f;
  return S3_FOLDERS.density;
}

function buildS3ImageUrl(key) {
  return `/api/s3-image?key=${encodeURIComponent(key)}`;
}

function extractS3Key(photoUrlOrKey = '') {
  const raw = String(photoUrlOrKey || '').trim();
  if (!raw) return null;
  if (raw.startsWith('/api/s3-image')) {
    const qIdx = raw.indexOf('key=');
    if (qIdx >= 0) {
      const decoded = decodeURIComponent(raw.slice(qIdx + 4).split('&')[0]);
      if (ALLOWED_PREFIXES.some((p) => decoded.startsWith(p)) && !decoded.includes('..')) {
        return decoded;
      }
    }
    return null;
  }
  if (ALLOWED_PREFIXES.some((p) => raw.startsWith(p)) && !raw.includes('..')) {
    return raw;
  }
  return null;
}

function parseMetaFromKey(key = '') {
  const base = path.basename(key);
  // Format: pan_<saltpanId>_<YYYY-MM-DD>_<kind>_<ts>_<rand>.<ext>
  const m = base.match(/^pan_(\d+)_(\d{4}-\d{2}-\d{2})_([a-z0-9-]+)_(\d+)_/i);
  if (!m) return { saltpanId: null, entryDate: null, kind: null, ts: 0 };
  return {
    saltpanId: Number(m[1]),
    entryDate: m[2],
    kind: m[3].toLowerCase(),
    ts: Number(m[4] || 0),
  };
}

async function uploadBufferToS3({
  buffer,
  mimetype = 'image/jpeg',
  originalname = 'photo.jpg',
  folder = 'density',
  saltpanId = null,
  entryDate = null,
  kind = 'photo',
}) {
  const client = getS3Client();
  const s3Folder = resolveS3Folder(folder);
  const ext = path.extname(originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '') || '.jpg';
  const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(String(entryDate || ''))
    ? String(entryDate)
    : new Date().toISOString().slice(0, 10);
  const kindPart = String(kind || 'photo').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'photo';
  const sidPart = Number(saltpanId) > 0 ? `pan_${Number(saltpanId)}_${datePart}_${kindPart}_` : `${kindPart}_${datePart}_`;
  const unique = `${Date.now()}_${crypto.randomBytes(5).toString('hex')}${safeExt}`;
  const filename = `${sidPart}${unique}`;
  const key = `${s3Folder}/${filename}`;

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: S3_BUCKET,
        Key: key,
        Body: buffer,
        ContentType: mimetype || 'image/jpeg',
      })
    );
    return {
      key,
      bucket: S3_BUCKET,
      folder: s3Folder,
      url: buildS3ImageUrl(key),
      filename,
    };
  } catch (err) {
    const isMissingCreds =
      err?.name === 'CredentialsProviderError' ||
      String(err?.message || '').toLowerCase().includes('credential');
    if (!isMissingCreds) throw err;

    // Local dev fallback when AWS credentials / EC2 IAM role are not present
    const localDir = path.join(UPLOAD_ROOT, s3Folder);
    if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
    fs.writeFileSync(path.join(localDir, filename), buffer);
    return {
      key,
      bucket: 'local-fallback',
      folder: s3Folder,
      url: `/uploads/${s3Folder}/${filename}`,
      filename,
    };
  }
}

async function getObjectFromS3(keyOrUrl) {
  const key = extractS3Key(keyOrUrl);
  if (!key) return null;
  const client = getS3Client();
  const resp = await client.send(
    new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
    })
  );
  const chunks = [];
  for await (const chunk of resp.Body) {
    chunks.push(chunk);
  }
  return {
    key,
    buffer: Buffer.concat(chunks),
    contentType: resp.ContentType || 'image/jpeg',
  };
}

async function listFolderObjects(folder = 'density') {
  const s3Folder = resolveS3Folder(folder);
  const prefix = `${s3Folder}/`;
  try {
    const client = getS3Client();
    const resp = await client.send(
      new ListObjectsV2Command({
        Bucket: S3_BUCKET,
        Prefix: prefix,
        MaxKeys: 1000,
      })
    );
    const contents = resp.Contents || [];
    return contents
      .filter((obj) => obj.Key && obj.Key !== prefix && obj.Size > 0)
      .map((obj) => {
        const meta = parseMetaFromKey(obj.Key);
        return {
          key: obj.Key,
          url: buildS3ImageUrl(obj.Key),
          lastModified: obj.LastModified ? new Date(obj.LastModified).getTime() : meta.ts,
          ...meta,
        };
      })
      .sort((a, b) => b.lastModified - a.lastModified);
  } catch {
    const localDir = path.join(UPLOAD_ROOT, s3Folder);
    if (!fs.existsSync(localDir)) return [];
    return fs.readdirSync(localDir)
      .map((name) => {
        const full = path.join(localDir, name);
        const stat = fs.statSync(full);
        const key = `${s3Folder}/${name}`;
        const meta = parseMetaFromKey(key);
        return {
          key,
          url: `/uploads/${s3Folder}/${name}`,
          lastModified: stat.mtimeMs || meta.ts,
          ...meta,
        };
      })
      .sort((a, b) => b.lastModified - a.lastModified);
  }
}

function toIsoDate(val) {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(val).trim();
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getUTCFullYear();
    const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const d = String(parsed.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

async function enrichEntriesWithS3Photos(entries = []) {
  if (!Array.isArray(entries) || entries.length === 0 || !isS3Configured()) return entries;
  try {
    const objs = await listFolderObjects('density');
    return entries.map((e) => {
      if (String(e.EntryType || 'DAILY').toUpperCase() !== 'DAILY') return e;
      const sid = Number(e.SaltpanId || 0);
      const dStr = toIsoDate(e.EntryDate);
      const matches = objs.filter(
        (o) => o.saltpanId === sid && (!dStr || !o.entryDate || o.entryDate === dStr)
      );
      const densityObj = matches.find((o) => o.kind === 'density') || null;
      const tempObj = matches.find((o) => o.kind === 'temperature') || null;
      const fallbackDensity = densityObj || matches[0] || null;
      const fallbackTemp = tempObj || (matches.find((o) => o.key !== fallbackDensity?.key) || null);
      const urls = [fallbackDensity?.url, fallbackTemp?.url].filter(Boolean);
      return {
        ...e,
        DensityPhotoUrl: e.DensityPhotoUrl || fallbackDensity?.url || null,
        TemperaturePhotoUrl: e.TemperaturePhotoUrl || fallbackTemp?.url || null,
        PhotoUrls: e.PhotoUrls || (urls.length > 0 ? JSON.stringify(urls) : null),
      };
    });
  } catch {
    return entries;
  }
}

async function enrichPipeInspectionsWithS3Photos(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0 || !isS3Configured()) return rows;
  try {
    const objs = await listFolderObjects('pipe');
    return rows.map((r) => {
      const sid = Number(r.SaltpanId || 0);
      const dStr = toIsoDate(r.InspectionDate);
      const pipeMatches = objs.filter(
        (o) => o.saltpanId === sid && o.kind !== 'cleaned' && (!dStr || !o.entryDate || o.entryDate === dStr)
      );
      const fallbackPipe = pipeMatches[0] || objs.find((o) => o.saltpanId === sid && o.kind !== 'cleaned') || null;
      const cleanedMatch = objs.find(
        (o) => o.saltpanId === sid && o.kind === 'cleaned'
      ) || null;
      return {
        ...r,
        PhotoUrl: r.PhotoUrl || fallbackPipe?.url || null,
        CleanedProofPhotoUrl: r.CleanedProofPhotoUrl || cleanedMatch?.url || null,
      };
    });
  } catch {
    return rows;
  }
}

module.exports = {
  S3_BUCKET,
  AWS_REGION,
  S3_FOLDERS,
  isS3Configured,
  resolveS3Folder,
  toIsoDate,
  buildS3ImageUrl,
  extractS3Key,
  uploadBufferToS3,
  getObjectFromS3,
  listFolderObjects,
  enrichEntriesWithS3Photos,
  enrichPipeInspectionsWithS3Photos,
};
