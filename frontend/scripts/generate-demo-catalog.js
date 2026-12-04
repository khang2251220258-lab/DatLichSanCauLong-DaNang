import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseCsv } from '../../backend/scripts/demo-facility-csv-import.js';
import { mapDaNangDistrict } from '../../backend/scripts/demo-facility-district-mapping.js';

const root = resolve(import.meta.dirname, '..', '..');
const parsed = parseCsv(readFileSync(resolve(root, 'data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv'), 'utf8'));
const output = parsed.records.map(row => {
  const mapping = mapDaNangDistrict(row.address);
  return {
    id: row.demo_id,
    name: row.name.replace(' Demo ', ' '),
    address: row.address,
    district: mapping.district,
    district_status: mapping.status,
    district_evidence_url: mapping.source,
    courts: Number(row.court_count_demo),
    opening_time: row.open_time_demo,
    closing_time: row.close_time_demo,
    hourly_price_vnd: Number(row.hourly_price_vnd_demo),
    cancellation_hours: Number(row.cancellation_hours_demo),
    illustration: { source_page: row.image_source_page, author: row.image_author, license: row.image_license },
    booking_enabled: false,
    data_notice: 'Thông tin mô phỏng chỉ để tham khảo. Cơ sở này chưa được xác nhận là đối tác của nền tảng.',
  };
});
if (output.length !== 50 || output.some(row => !row.id || !row.name || !row.address)) throw new Error('DEMO_CATALOG_GENERATION_INVALID');
const outputPath = resolve(root, 'frontend/src/generated/demoCatalog.json');
const contents = `${JSON.stringify(output, null, 2)}\n`;
let current;
try { current = readFileSync(outputPath, 'utf8'); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
if (current !== contents) {
  const temporaryPath = `${outputPath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, contents, 'utf8');
  renameSync(temporaryPath, outputPath);
}
