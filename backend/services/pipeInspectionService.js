const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const { UPLOAD_ROOT } = require('../middleware/upload');
const { extractS3Key, getObjectFromS3 } = require('./s3Service');

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round2(n) {
  return Number(Number(n || 0).toFixed(2));
}

function resolveUploadFilePath(photoUrl = '') {
  const s3Key = extractS3Key(photoUrl);
  if (s3Key) return s3Key;
  const cleanName = path.basename(String(photoUrl || '').split('?')[0]);
  if (!cleanName) return null;
  const candidates = [
    path.join(UPLOAD_ROOT, cleanName),
    path.join(UPLOAD_ROOT, 'pipe-entry-image', cleanName),
    path.join(UPLOAD_ROOT, 'density-entry-image', cleanName),
    path.join(UPLOAD_ROOT, 'labour-entry-image', cleanName),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function detectMimeType(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

async function tryGeminiPipeVision(bytes, mimeType = 'image/jpeg') {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !bytes) return null;

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    'You are inspecting a saltpan water/brine supply pipe photo uploaded by a field supervisor.',
    'Analyze whether the pipe or its interior/opening shows dirt, mud, silt, algae, rust sediment, or blockage ("DIRTY") versus being clear and free of significant dirt ("CLEAN").',
    'Return ONLY JSON in this exact structure:',
    '{"aiStatus":"CLEAN"|"DIRTY","dirtPercentage":number_0_to_100,"confidencePct":number_0_to_100,"detectedDetails":"concise technical findings","actionRecommendation":"clear next step for supervisor"}',
  ].join('\n');

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        parts: [
          { text: prompt },
          { inlineData: { mimeType, data: bytes.toString('base64') } },
        ],
      }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    }),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  const aiStatus = String(parsed.aiStatus || '').toUpperCase() === 'DIRTY' ? 'DIRTY' : 'CLEAN';
  const dirtPercentage = clamp(round2(parsed.dirtPercentage), 0, 100);
  return {
    aiStatus,
    dirtPercentage,
    cleanPercentage: round2(100 - dirtPercentage),
    confidencePct: clamp(round2(parsed.confidencePct || 90), 50, 100),
    analysisEngine: 'GEMINI_VISION',
    detectedDetails: String(parsed.detectedDetails || (aiStatus === 'DIRTY' ? 'Dirt / sediment buildup detected in pipe.' : 'Pipe looks clean and clear.')).slice(0, 950),
    actionRecommendation: String(
      parsed.actionRecommendation ||
      (aiStatus === 'DIRTY'
        ? 'CLEAN REQUIRED: Pipe appears filled with dirt/silt. Please clean the pipe thoroughly and upload an updated photo.'
        : 'Pipe is clean and clear for water/brine supply.')
    ).slice(0, 480),
  };
}

function decodeImagePixelsFromBuffer(buf, fileName = '') {
  if (!buf || buf.length === 0) return null;
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext === '.png' || (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) {
    const png = PNG.sync.read(buf);
    return { width: png.width, height: png.height, data: png.data };
  }
  if (ext === '.jpg' || ext === '.jpeg' || (buf[0] === 0xff && buf[1] === 0xd8)) {
    const decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
    return { width: decoded.width, height: decoded.height, data: decoded.data };
  }
  return null;
}

function analyzePixelBuffer({ width, height, data }) {
  const stepX = Math.max(1, Math.floor(width / 100));
  const stepY = Math.max(1, Math.floor(height / 100));

  let totalWeight = 0;
  let darkGrimeWeight = 0;
  let mudSiltWeight = 0;
  let algaeWeight = 0;
  let cleanBrightWeight = 0;
  let textureDiffSum = 0;
  let textureSamples = 0;

  for (let y = 0; y < height; y += stepY) {
    const inCenterY = y >= height * 0.15 && y <= height * 0.85;
    for (let x = 0; x < width; x += stepX) {
      const inCenterX = x >= width * 0.15 && x <= width * 0.85;
      const w = inCenterX && inCenterY ? 1.5 : 1.0;

      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      totalWeight += w;

      const isDarkGrime = lum < 0.27;
      const isMudBrown = r > g && g >= b - 5 && (r - b) >= 20 && lum >= 0.12 && lum < 0.68;
      const isMurkyAlgae = g > r + 10 && g > b + 10 && lum < 0.55;
      const isCleanLight = lum >= 0.60 && Math.abs(r - b) < 35;
      const isCleanBlueWater = b >= r + 10 && lum >= 0.32;

      if (isDarkGrime) darkGrimeWeight += w;
      else if (isMudBrown) mudSiltWeight += w;
      else if (isMurkyAlgae) algaeWeight += w;
      else if (isCleanLight || isCleanBlueWater) cleanBrightWeight += w;

      if (x + stepX < width) {
        const idxNext = (y * width + (x + stepX)) * 4;
        const lumNext = (0.299 * data[idxNext] + 0.587 * data[idxNext + 1] + 0.114 * data[idxNext + 2]) / 255;
        textureDiffSum += Math.abs(lum - lumNext);
        textureSamples += 1;
      }
    }
  }

  const darkPct = (darkGrimeWeight / Math.max(1, totalWeight)) * 100;
  const mudPct = (mudSiltWeight / Math.max(1, totalWeight)) * 100;
  const algaePct = (algaeWeight / Math.max(1, totalWeight)) * 100;
  const cleanSurfacePct = (cleanBrightWeight / Math.max(1, totalWeight)) * 100;
  const avgTexture = textureSamples > 0 ? textureDiffSum / textureSamples : 0;

  const rawDirt = darkPct + mudPct + algaePct;
  const textureBoost = avgTexture > 0.09 ? Math.min(12, (avgTexture - 0.09) * 80) : 0;
  const dirtPercentage = clamp(round2(rawDirt + (rawDirt > 15 ? textureBoost : 0)), 0, 100);
  const cleanPercentage = round2(100 - dirtPercentage);
  const aiStatus = dirtPercentage >= 35 ? 'DIRTY' : 'CLEAN';
  const confidencePct = round2(clamp(74 + Math.abs(dirtPercentage - 35) * 0.55, 74, 98));

  const findings = [];
  if (mudPct >= 8) findings.push(`brown mud/silt tones (${round2(mudPct)}%)`);
  if (darkPct >= 8) findings.push(`dark grime/blockage areas (${round2(darkPct)}%)`);
  if (algaePct >= 5) findings.push(`murky algae/sludge (${round2(algaePct)}%)`);
  if (cleanSurfacePct >= 25) findings.push(`clean/clear pipe regions (${round2(cleanSurfacePct)}%)`);

  const detectedDetails = aiStatus === 'DIRTY'
    ? `Pipe shows significant dirt/sediment accumulation (${dirtPercentage}% dirt score): ${findings.join(', ') || 'heavy dark/muddy interior'}.`
    : `Pipe appears clean and clear (${cleanPercentage}% clean score): ${findings.join(', ') || 'clear pipe walls with minimal sediment'}.`;

  const actionRecommendation = aiStatus === 'DIRTY'
    ? `CLEAN PIPE REQUIRED: AI detected ${dirtPercentage}% dirt/mud buildup. Please clean the pipe thoroughly and upload a fresh photo after cleaning.`
    : `Pipe is clean (${cleanPercentage}% clear). Approved for monthly pipe inspection record.`;

  return {
    aiStatus,
    dirtPercentage,
    cleanPercentage,
    confidencePct,
    analysisEngine: 'CV_PIXEL_ANALYZER',
    detectedDetails,
    actionRecommendation,
  };
}

async function analyzePipeImage({ photoUrl, clientMetrics = null }) {
  const s3Key = extractS3Key(photoUrl);
  let bytes = null;
  let mimeType = 'image/jpeg';
  let fileNameForExt = photoUrl || 'photo.jpg';

  if (s3Key) {
    const s3Obj = await getObjectFromS3(s3Key);
    if (!s3Obj || !s3Obj.buffer) {
      throw new Error('Uploaded pipe photo could not be found in S3');
    }
    bytes = s3Obj.buffer;
    mimeType = s3Obj.contentType || detectMimeType(s3Key);
    fileNameForExt = s3Key;
  } else {
    const filePath = resolveUploadFilePath(photoUrl);
    if (!filePath) {
      throw new Error('Uploaded pipe photo file could not be found on server');
    }
    bytes = fs.readFileSync(filePath);
    mimeType = detectMimeType(filePath);
    fileNameForExt = filePath;
  }

  if (process.env.GEMINI_API_KEY) {
    try {
      const geminiResult = await tryGeminiPipeVision(bytes, mimeType);
      if (geminiResult) return geminiResult;
    } catch (err) {
      console.warn('[Pipe AI] Gemini Vision fallback to CV Pixel Analyzer:', err.message);
    }
  }

  const decoded = decodeImagePixelsFromBuffer(bytes, fileNameForExt);
  if (decoded && decoded.width > 0 && decoded.height > 0) {
    return analyzePixelBuffer(decoded);
  }

  if (clientMetrics && typeof clientMetrics.dirtPercentage === 'number') {
    const dirtPercentage = clamp(round2(clientMetrics.dirtPercentage), 0, 100);
    const cleanPercentage = round2(100 - dirtPercentage);
    const aiStatus = dirtPercentage >= 35 ? 'DIRTY' : 'CLEAN';
    return {
      aiStatus,
      dirtPercentage,
      cleanPercentage,
      confidencePct: clamp(round2(clientMetrics.confidencePct || 82), 60, 96),
      analysisEngine: 'CV_CLIENT_CANVAS',
      detectedDetails: aiStatus === 'DIRTY'
        ? `Pipe shows ${dirtPercentage}% dirt/mud/dark sediment tones across sampled interior pixels.`
        : `Pipe appears clean and clear (${cleanPercentage}% clear surface tones).`,
      actionRecommendation: aiStatus === 'DIRTY'
        ? `CLEAN PIPE REQUIRED: AI detected ${dirtPercentage}% dirt buildup. Please clean the pipe and upload a clean photo.`
        : 'Pipe is clean and clear for monthly inspection.',
    };
  }

  return {
    aiStatus: 'CLEAN',
    dirtPercentage: 10,
    cleanPercentage: 90,
    confidencePct: 75,
    analysisEngine: 'FALLBACK_BASIC',
    detectedDetails: 'Image format unsupported by pixel decoder; visual review recommended by Manager.',
    actionRecommendation: 'Photo uploaded for Manager & MD visual verification.',
  };
}

module.exports = {
  analyzePipeImage,
  analyzePixelBuffer,
  resolveUploadFilePath,
};
