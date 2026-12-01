import { expect, it, vi } from 'vitest';
import { loadAllFacilityPages, unifiedFacilityResults } from '../src/features/facilities/unifiedFacilityResults';

it('loads every API page before global sorting and slicing with source-qualified keys', async () => {
  const api = Array.from({length:101},(_,i)=>({id:String(i+1),name:i===100?'A sân':'Z sân '+i}));
  const request = vi.fn(async path => {
    const page = Number(new URL(path,'https://test.invalid').searchParams.get('page'));
    return {meta:{page,page_size:100,total:101},data:api.slice((page-1)*100,page*100)};
  });
  const {data} = await loadAllFacilityPages('/facilities?q=sân',{},request);
  expect(request).toHaveBeenCalledTimes(2);
  const previews = [{id:'101',name:'B sân',district:'X',address:'Y',hourly_price_vnd:80000}];
  const params = new URLSearchParams({sort:'name_asc',page_size:'2'});
  const first = unifiedFacilityResults(data,previews,params);
  expect(first.total).toBe(102);
  expect(first.rows.map(row=>row.key)).toEqual(['api:101','preview:101']);
  expect(first.rows[1].facility.booking_eligibility).toBe('PREVIEW_ONLY');
  params.set('page','51');
  expect(unifiedFacilityResults(data,previews,params).rows).toHaveLength(2);
  params.set('page','52');
  expect(unifiedFacilityResults(data,previews,params).page).toBe(51);
});

it('deduplicates an operational synthetic key during the hybrid cutover', () => {
  const preview = {id:'DEMO-FAC-050',name:'Demo',district:'X',address:'Y',hourly_price_vnd:80000};
  const api = {id:'101',external_key:preview.id,name:'Demo',booking_eligibility:'BOOKABLE',
    data_classification:'SYNTHETIC_GRADUATION_DEMO'};
  expect(unifiedFacilityResults([api],[preview],new URLSearchParams()).rows.map(row=>row.key)).toEqual(['api:101']);
  expect(unifiedFacilityResults([], [preview],new URLSearchParams()).rows.map(row=>row.key)).toEqual(['preview:DEMO-FAC-050']);
});

it('fails instead of giving partial or duplicate results if API pagination shifts', async () => {
  const rows = Array.from({length:100},(_,i)=>({id:String(i+1)}));
  const request = vi.fn()
    .mockResolvedValueOnce({meta:{page:1,page_size:100,total:101},data:rows})
    .mockResolvedValueOnce({meta:{page:2,page_size:100,total:101},data:[rows[0]]});
  await expect(loadAllFacilityPages('/facilities',{},request)).rejects.toThrow('FACILITY_PAGE_INCONSISTENT');
});
