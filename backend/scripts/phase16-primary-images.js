import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { v2 as cloudinary } from 'cloudinary';
import { imageInput } from '../src/modules/facilities/presentation/validation.js';
import { createImageStorage } from '../src/modules/facilities/presentation/storage.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const demoKeys = Object.freeze(Array.from({ length:50 }, (_, i) => `DEMO-FAC-${String(i+1).padStart(3,'0')}`));
const svgDir = join(root, 'frontend/public/demo-facilities');
const webpDir = join(root, '50_anh_cau_long');
const inventoryDir = join(root, 'docs/data-import/demo-facility-images.manifest.json');
const illustrations = JSON.parse(readFileSync(join(root,'frontend/src/generated/demoFacilityIllustrations.json'),'utf8')).records;
const publicIdFor = (key, digest) => `facility-images/phase16-primary/${key.toLowerCase()}-${digest}`;
const validHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const https = value => {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }
  catch { return false; }
};

async function inspectWebp(bytes) {
  await imageInput({ buffer:bytes, mimetype:'image/webp' });
  const { width, height } = await sharp(bytes).metadata();
  return { bytes:bytes.length, width, height, sha256:sha256(bytes) };
}

function renderIllustration(source, key) {
  // Project SVGs include the original demo ID in the visible caption.
  const svg = Buffer.from(source.toString('utf8').replace(/DEMO-FAC-\d{3}/g, key), 'utf8');
  return sharp(svg, { failOn:'warning' }).resize({ width:1280 }).webp({ quality:85 }).toBuffer();
}

export async function makeImagePlan(overrides = {}) {
  const manifestBytes = readFileSync(inventoryDir);
  const reference = JSON.parse(manifestBytes);
  if (reference.approved_for_upload !== false || illustrations.length !== 5
    || !overrides || Array.isArray(overrides) || typeof overrides !== 'object'
    || Object.keys(overrides).some(key => !demoKeys.includes(key))) throw new Error('PHASE16_IMAGE_INPUT_INVALID');
  const svgs = readdirSync(svgDir).sort();
  if (JSON.stringify(svgs) !== JSON.stringify(illustrations.map(row => row.path.split('/').at(-1)).sort()))
    throw new Error('PHASE16_SVG_INVENTORY_INVALID');
  const svgInventory = [];
  for (const name of svgs) {
    const source = readFileSync(join(svgDir,name));
    const rendered = await renderIllustration(source, name.slice(0,-4).toUpperCase());
    svgInventory.push({ file:name, sourceSha256:sha256(source), ...await inspectWebp(rendered) });
  }
  const webps = readdirSync(webpDir).sort();
  if (webps.length !== 46 || !webps.every((name, i) => name === `${String(i+1).padStart(2,'0')}.webp`))
    throw new Error('PHASE16_WEBP_INVENTORY_INVALID');
  const webpInventory = [];
  for (const name of webps) webpInventory.push({ file:name, ...await inspectWebp(readFileSync(join(webpDir,name))) });

  const records = [];
  for (const [i, key] of demoKeys.entries()) {
    const override = overrides[key];
    if (override !== undefined) {
      const image = webpInventory.find(row => row.file === override?.file && row.sha256 === override?.sha256);
      if (!image || !https(override.sourceUrl) || !https(override.licenseUrl)
        || typeof override.author !== 'string' || !override.author.trim()
        || typeof override.attribution !== 'string' || !override.attribution.trim()
        || override.permissionStatus !== 'USER_ATTESTED_PERMISSION')
        throw new Error('PHASE16_WEBP_RIGHTS_AND_MAPPING_REQUIRED');
      records.push({ key, kind:'webp', file:image.file, sha256:image.sha256, sourceSha256:image.sha256,
        sourceUrl:override.sourceUrl, licenseUrl:override.licenseUrl, author:override.author,
        attribution:override.attribution });
      continue;
    }
    const preferred = illustrations.find(row => row.demo_id === key) ?? illustrations[i % illustrations.length];
    const image = svgInventory.find(row => preferred.path.endsWith('/'+row.file));
    const cover = await renderIllustration(readFileSync(join(svgDir,image.file)),key);
    records.push({ key, kind:'svg-illustration', file:image.file, sha256:sha256(cover), sourceSha256:image.sourceSha256,
      sourceUrl:null, licenseUrl:null, author:'BOOKING SanTheThao', attribution:'Minh họa do dự án tạo, chuyển từ SVG sang WebP.' });
  }
  return { version:1, referenceManifestSha256:sha256(manifestBytes), referenceSources:reference.images.length,
    webpInventory, svgInventory, records };
}

export function approvedCoverRows(evidence) {
  if (evidence?.status !== 'DELIVERY_VERIFIED' || !validHash(evidence.planSha256)
    || !/^[a-z0-9-]+$/.test(evidence.cloudName ?? '') || !Array.isArray(evidence.covers)
    || evidence.covers.length !== demoKeys.length) throw new Error('PHASE16_IMAGE_DELIVERY_EVIDENCE_REQUIRED');
  const rows = new Map();
  for (const [index, row] of evidence.covers.entries()) {
    if (row.key !== demoKeys[index] || !validHash(row.sha256)
      || row.publicId !== publicIdFor(row.key, row.sha256)
      || !['svg-illustration','webp'].includes(row.kind)
      || typeof row.author !== 'string' || !row.author.trim()
      || typeof row.attribution !== 'string' || !row.attribution.trim()
      || (row.kind === 'webp' && (!https(row.sourceUrl) || !https(row.licenseUrl)))
      || (row.kind === 'svg-illustration' && (row.sourceUrl !== null || row.licenseUrl !== null)))
      throw new Error('PHASE16_IMAGE_COVER_REJECTED');
    rows.set(row.key, { public_id:row.publicId, asset_key:`PHASE16-COVER-${row.key}-${row.sha256}`,
      source_url:row.sourceUrl, author:row.author,
      attribution:row.licenseUrl ? `${row.attribution} · ${row.licenseUrl}` : row.attribution });
  }
  return rows;
}

function coverError(code, key, property) {
  return Object.assign(new Error(code), { coverKey: key, property });
}

export async function readCloudinaryCoverAsset(readResource) {
  try {
    return await readResource();
  } catch (error) {
    if ((error?.http_code ?? error?.error?.http_code) === 404) return null;
    throw new Error('PHASE16_IMAGE_ADMIN_READ_FAILED');
  }
}

export async function publishPlan(plan, storage, { getAsset, readDelivery }) {
  const covers = [];
  for (const row of plan.records) {
    const dir = row.kind === 'webp' ? webpDir : svgDir;
    const source = readFileSync(join(dir,row.file));
    const bytes = row.kind === 'webp' ? source
      : await renderIllustration(source, row.key);
    if (sha256(source) !== row.sourceSha256 || sha256(bytes) !== row.sha256)
      throw new Error('PHASE16_IMAGE_SOURCE_DRIFT');
    const publicId = publicIdFor(row.key,row.sha256);
    let asset = await getAsset(publicId);
    if (asset === null) {
      await storage.upload(bytes, publicId);
      asset = await getAsset(publicId);
    }
    if (!asset) throw coverError('PHASE16_IMAGE_ASSET_UNAVAILABLE', row.key, 'asset');
    const expected = { public_id:publicId, resource_type:'image', type:'upload', format:'webp', bytes:bytes.length };
    for (const [property, value] of Object.entries(expected)) {
      if (asset[property] !== value) throw coverError('PHASE16_IMAGE_ASSET_MISMATCH', row.key, property);
    }
    if (!Number.isSafeInteger(asset.version) || asset.version <= 0)
      throw coverError('PHASE16_IMAGE_ASSET_MISMATCH', row.key, 'version');
    const delivered = await readDelivery(publicId, asset.version);
    if (delivered === null) throw coverError('PHASE16_IMAGE_DELIVERY_UNAVAILABLE', row.key, 'http_404');
    if (sha256(delivered) !== row.sha256)
      throw coverError('PHASE16_IMAGE_DELIVERY_MISMATCH', row.key, 'sha256');
    covers.push({ ...row, publicId });
  }
  return covers;
}

async function main() {
  const [mode, output, reviewedPlan, expectedHash, approval, approvedCloudName] = process.argv.slice(2);
  if (!output) throw new Error('PHASE16_IMAGE_OUTPUT_REQUIRED');
  if (existsSync(output)) throw new Error('PHASE16_IMAGE_OUTPUT_EXISTS');
  if (mode === '--plan') {
    const overrides = reviewedPlan ? JSON.parse(readFileSync(reviewedPlan,'utf8').replace(/^\uFEFF/,'')) : {};
    const plan = await makeImagePlan(overrides);
    const bytes = JSON.stringify(plan,null,2)+'\n';
    writeFileSync(output,bytes,{ flag:'wx' });
    console.log(JSON.stringify({ status:'IMAGE_PLAN_READY', sha256:sha256(bytes), covers:50,
      svgCovers:plan.records.filter(row => row.kind === 'svg-illustration').length }));
    return;
  }
  if (mode !== '--upload' || approval !== 'I_APPROVE_PHASE16_CLOUDINARY_COVERS'
    || !validHash(expectedHash)) throw new Error('PHASE16_IMAGE_UPLOAD_APPROVAL_REQUIRED');
  const approved = readFileSync(reviewedPlan);
  if (sha256(approved) !== expectedHash) throw new Error('PHASE16_IMAGE_PLAN_HASH_MISMATCH');
  const parsed = JSON.parse(approved);
  const overrides = Object.fromEntries(parsed.records.filter(row => row.kind === 'webp')
    .map(row => [row.key,{ ...row, permissionStatus:'USER_ATTESTED_PERMISSION' }]));
  const plan = await makeImagePlan(overrides);
  if (JSON.stringify(plan) !== JSON.stringify(parsed)) throw new Error('PHASE16_IMAGE_PLAN_DRIFT');
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  if (!/^[a-z0-9-]+$/.test(cloudName ?? '') || cloudName !== approvedCloudName)
    throw new Error('PHASE16_IMAGE_APPROVED_CLOUD_REQUIRED');
  const storage = createImageStorage();
  storage.ready();
  const covers = await publishPlan(plan, storage, {
    getAsset(publicId) {
      return readCloudinaryCoverAsset(() => cloudinary.api.resource(publicId, { cloud_name:cloudName,
          api_key:process.env.CLOUDINARY_API_KEY, api_secret:process.env.CLOUDINARY_API_SECRET,
          resource_type:'image', type:'upload', timeout:12000 }));
    },
    async readDelivery(publicId, version) {
      const url = `https://res.cloudinary.com/${cloudName}/image/upload/v${version}/${publicId}.webp`;
      const response = await fetch(url, { redirect:'error', signal:AbortSignal.timeout(12000) });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('PHASE16_IMAGE_DELIVERY_UNAVAILABLE');
      return Buffer.from(await response.arrayBuffer());
    },
  });
  const evidence = { status:'DELIVERY_VERIFIED', planSha256:expectedHash, cloudName, covers };
  approvedCoverRows(evidence);
  const bytes = JSON.stringify(evidence,null,2)+'\n';
  writeFileSync(output,bytes,{ flag:'wx' });
  console.log(JSON.stringify({ status:evidence.status, sha256:sha256(bytes), covers:covers.length }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    const code = /^PHASE16_[A-Z0-9_]+$/.test(error?.message ?? '') ? error.message : 'PHASE16_IMAGE_PACKAGE_BLOCKED';
    console.error(JSON.stringify({ code, key:demoKeys.includes(error?.coverKey) ? error.coverKey : undefined,
      property:['asset','public_id','resource_type','type','format','bytes','version','http_404','sha256'].includes(error?.property)
        ? error.property : undefined }));
    process.exitCode=1;
  });
}
