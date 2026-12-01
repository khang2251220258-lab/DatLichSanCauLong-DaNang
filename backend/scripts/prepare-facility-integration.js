import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCsv } from './demo-facility-csv-import.js';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const positive = value => /^\d+$/.test(value ?? '') && Number.isSafeInteger(Number(value)) && Number(value) > 0;
const time = value => /^(?:[01]\d|2[0-3]):(?:00|30)$/.test(value ?? '');
const normalized = value => (value ?? '').trim().normalize('NFC').toLowerCase();

export function inspectWebp(name, bytes) {
  const valid = /\.webp$/i.test(name) && bytes.length >= 20 && bytes.toString('ascii',0,4) === 'RIFF' &&
    bytes.readUInt32LE(4) === bytes.length - 8 && bytes.toString('ascii',8,12) === 'WEBP' &&
    ['VP8 ','VP8L','VP8X'].includes(bytes.toString('ascii',12,16)) &&
    bytes.readUInt32LE(16) <= bytes.length - 20;
  return {name:basename(name),sha256:sha256(bytes),bytes:bytes.length,format:valid?'WEBP':'UNSUPPORTED',rights:'REVIEW_REQUIRED'};
}

export function prepareFacilityManifest(bytes, imageInventory = [], projectIllustrations = new Map()) {
  const {records} = parseCsv(bytes.toString('utf8'));
  const usedKeys = new Set(), usedFacilities = new Set();
  const facilities = records.map(row => {
    const key = row.demo_id?.trim(), warnings = [];
    const identity = JSON.stringify([normalized(row.name),normalized(row.address)]);
    if (!/^DEMO-FAC-\d+$/.test(key ?? '')) warnings.push('INVALID_EXTERNAL_KEY');
    if (usedKeys.has(key)) warnings.push('DUPLICATE_EXTERNAL_KEY');
    if (usedFacilities.has(identity)) warnings.push('DUPLICATE_FACILITY');
    usedKeys.add(key); usedFacilities.add(identity);
    if (!normalized(row.name) || !normalized(row.address)) warnings.push('MISSING_NAME_OR_ADDRESS');
    if ([row.latitude,row.longitude].some(value => normalized(value)) &&
      (!normalized(row.latitude) || !normalized(row.longitude) || !Number.isFinite(Number(row.latitude)) ||
      !Number.isFinite(Number(row.longitude)) || Math.abs(Number(row.latitude))>90 || Math.abs(Number(row.longitude))>180))
      warnings.push('INVALID_COORDINATES');
    if (!positive(row.court_count_demo) || Number(row.court_count_demo)>100) warnings.push('INVALID_COURT_COUNT');
    if (!positive(row.hourly_price_vnd_demo)) warnings.push('INVALID_PRICE');
    if (!time(row.open_time_demo) || !time(row.close_time_demo) || row.close_time_demo <= row.open_time_demo) warnings.push('INVALID_HOURS');
    if (normalized(row.is_demo)!=='true' || normalized(row.approved_for_prod_import)!=='false') warnings.push('INVALID_DEMO_FLAGS');
    if (warnings.length) throw new Error(`FACILITY_INPUT_INVALID: ${key ?? '(missing)'} ${warnings.join(',')}`);
    warnings.push('ADDRESS_PROVENANCE_REVIEW','OWNER_ASSIGNMENT_REQUIRED','TERMS_REQUIRED','LOCAL_IMAGE_MAPPING_REQUIRED','IMAGE_RIGHTS_REVIEW');
    if (!row.image_url_illustration) warnings.push('SOURCE_ILLUSTRATION_MISSING');
    return {
      externalKey:key,rowSha256:sha256(JSON.stringify(Object.entries(row).sort(([a],[b])=>a.localeCompare(b,'en')))),
      name:row.name,address:row.address,classification:'SYNTHETIC_GRADUATION_DEMO',
      courts:Array.from({length:Number(row.court_count_demo)},(_,index)=>({ordinal:index+1,externalKey:`${key}/court/${index+1}`,name:null})),
      hours:{open:row.open_time_demo,close:row.close_time_demo},hourlyPriceVnd:Number(row.hourly_price_vnd_demo),
      amenities:[],amenitiesStatus:'SOURCE_UNAVAILABLE',
      images:{sourceIllustration:row.image_url_illustration || null,sourcePage:row.image_source_page || null,
        claimedLicense:row.image_license || null,author:row.image_author || null,localAssetSha256:null,projectIllustration:projectIllustrations.get(key) ?? null,mappingStatus:'REVIEW_REQUIRED',rights:'REVIEW_REQUIRED'},
      ownerAssignment:row.owner_user_id ? 'UNVERIFIED_SOURCE_REFERENCE' : 'MISSING',
      contactConfiguration:'UNVERIFIED_SOURCE_PLACEHOLDERS',termsConfiguration:'MISSING',bookingEligibility:'PREVIEW_ONLY',importEligible:false,productionPublicationEligible:false,warnings,
    };
  });
  const assets = [...imageInventory].sort((a,b)=>a.name.localeCompare(b.name,'en'));
  const byDigest = new Map();
  for (const asset of assets) byDigest.set(asset.sha256,[...(byDigest.get(asset.sha256) ?? []),asset.name]);
  const duplicateImageGroups = [...byDigest.values()].filter(names=>names.length>1);
  return {version:1,mode:'OFFLINE_DRY_RUN',sourceDataset:{file:'bo_du_lieu_50_san_cau_long_da_nang_demo.csv',sha256:sha256(bytes)},
    facilities,assets,duplicateImageGroups,summary:{facilities:facilities.length,courts:facilities.reduce((n,row)=>n+row.courts.length,0),
      distinctIllustrationUrls:new Set(facilities.map(row=>row.images.sourceIllustration).filter(Boolean)).size,
      missingOrUnverifiedOwners:facilities.length,unmappedLocalImages:facilities.length,
      unsupportedImages:assets.filter(a=>a.format==='UNSUPPORTED').length,importEligible:0}};
}

export function classifyFacilityImport(manifest, existing = []) {
  const byKey = new Map();
  for (const row of existing) {
    if (byKey.has(row.externalKey)) throw new Error('DUPLICATE_EXISTING_EXTERNAL_KEY');
    byKey.set(row.externalKey,row);
  }
  return manifest.facilities.map(facility=>{
    const previous = byKey.get(facility.externalKey);
    const action = !previous ? 'CREATE_CANDIDATE' : previous.rowSha256 === facility.rowSha256 ? 'NO_CHANGE' : 'REVIEW_CONFLICT';
    return {externalKey:facility.externalKey,action,executionAllowed:false};
  });
}

// Inject an isolated adapter in tests. Reconcile by digest after an uncertain upload.
export async function reconcileReviewedAsset(asset, adapter) {
  if (asset.format !== 'WEBP' || asset.rights !== 'VERIFIED' || !/^[a-f0-9]{64}$/.test(asset.sha256))
    throw new Error('ASSET_REVIEW_REQUIRED');
  const publicId = `facility-import-preview/${asset.sha256}`;
  const existing = await adapter.find(publicId);
  if (existing) {
    if (existing.sha256 !== asset.sha256) throw new Error('ASSET_DIGEST_CONFLICT');
    return {publicId,action:'REUSE'};
  }
  try {
    const result = await adapter.upload({publicId,sha256:asset.sha256,overwrite:false});
    if (result?.publicId !== publicId || result.sha256 !== asset.sha256) throw new Error('ASSET_RESULT_MISMATCH');
    return {publicId,action:'CREATED'};
  } catch (error) {
    const final = await adapter.find(publicId);
    if (final?.sha256 === asset.sha256) return {publicId,action:'RECONCILED'};
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 2) throw new Error('OFFLINE_DRY_RUN_ONLY');
  const root = fileURLToPath(new URL('../../',import.meta.url));
  const imageDir = resolve(root,'50_anh_cau_long');
  const images = readdirSync(imageDir,{withFileTypes:true}).filter(entry=>entry.isFile())
    .map(entry=>inspectWebp(entry.name,readFileSync(resolve(imageDir,entry.name))));
  const svgManifest = JSON.parse(readFileSync(resolve(root,'frontend/src/generated/demoFacilityIllustrations.json'),'utf8'));
  const projectIllustrations = new Map(svgManifest.records.map(record => {
    if (!/^\/demo-facilities\/demo-fac-\d+\.svg$/.test(record.path)) throw new Error('ILLUSTRATION_PATH_INVALID');
    return [record.demo_id,{path:record.path,sha256:sha256(readFileSync(resolve(root,'frontend/public','.'+record.path))),
      source:'PROJECT_ILLUSTRATION_MANIFEST',rights:'PROJECT_DECLARED',actualVenue:false}];
  }));
  const manifest = prepareFacilityManifest(readFileSync(resolve(root,'data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv')),images,projectIllustrations);
  process.stdout.write(JSON.stringify(manifest,null,2)+'\n');
}
