import manifest from '../../generated/demoFacilityIllustrations.json';
import cutover from '../../generated/demoCatalogCutover.json';
import { cutoverMappingForDemoId, demoCutoverForEnvironment } from './demoCatalogCutover';

export function illustrationForDemoId(demoId) {
  const exact = manifest.records.find(record => record.demo_id === demoId);
  if (exact) return exact;
  const match = /^DEMO-FAC-(\d{3})$/.exec(String(demoId));
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 50 || manifest.records.length === 0) return null;
  const index = (Number(match[1]) - 1) % manifest.records.length;
  return { ...manifest.records[index], assigned_demo_id: demoId, reused: true };
}

export function illustrationForFacilityId(facilityId, cutoverData = demoCutoverForEnvironment(cutover,import.meta.env)) {
  const normalized = String(facilityId);
  return manifest.records.find(record =>
    record.facility_id === normalized && cutoverMappingForDemoId(cutoverData, record.demo_id) === normalized
  ) || null;
}

export { manifest as demoFacilityIllustrationManifest };
