import { describe, expect, it } from 'vitest';
import manifest from '../src/generated/demoFacilityIllustrations.json';
import cutover from '../src/generated/demoCatalogCutover.json';
import { illustrationForDemoId, illustrationForFacilityId } from '../src/features/facilities/demoFacilityIllustrations';

describe('demo Facility illustrations', () => {
  it('pins exactly five project-authored 16:9 illustrations', () => {
    expect(manifest.actual_venue_photos).toBe(false);
    expect(manifest.records).toHaveLength(5);
    expect(new Set(manifest.records.map(record => record.demo_id)).size).toBe(5);
    expect(new Set(manifest.records.map(record => record.path)).size).toBe(5);
    for (const record of manifest.records) {
      expect(record.width / record.height).toBe(16 / 9);
      expect(record.path).toMatch(/^\/demo-facilities\/demo-fac-\d{3}\.svg$/);
      expect(record.label).toBe('Ảnh minh họa');
    }
  });

  it('resolves exact illustrations and deterministically reuses the approved library for the remaining demo catalog', () => {
    expect(illustrationForDemoId('DEMO-FAC-002')?.facility_id).toBe('3');
    expect(illustrationForDemoId('DEMO-FAC-001')?.path).toMatch(/^\/demo-facilities\/demo-fac-\d{3}\.svg$/);
    expect(illustrationForDemoId('DEMO-FAC-001')?.reused).toBe(true);
    expect(illustrationForDemoId('DEMO-FAC-050')?.path).toBe(illustrationForDemoId('DEMO-FAC-050')?.path);
    expect(illustrationForDemoId('DEMO-FAC-999')).toBeNull();
  });

  it('only exposes an API illustration through verified selective cutover', () => {
    expect(illustrationForFacilityId('6', cutover)?.demo_id).toBe('DEMO-FAC-005');
    expect(illustrationForFacilityId('3', cutover)).toBeNull();
    expect(illustrationForFacilityId('6', { version: 1, records: [] })).toBeNull();
  });
});
