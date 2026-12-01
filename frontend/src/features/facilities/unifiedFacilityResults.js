import { api } from '../../services/api';
import { filterDemoCatalog } from './demoCatalogRules';
import { resultDetailPath } from './guestSearch';

export async function loadAllFacilityPages(path, options, request = api) {
  const params = new URLSearchParams(path.split('?')[1]);
  const data = [], ids = new Set();
  let first;
  for (let page = 1; ; page++) {
    params.set('page', String(page));
    params.set('page_size', '100');
    const result = await request('/facilities?' + params, options);
    first ??= result.meta;
    const { total, page_size } = result.meta;
    if (result.meta.page !== page || total !== first.total || page_size !== 100
      || result.data.length !== Math.min(100, Math.max(0,total-data.length))) {
      throw new Error('FACILITY_PAGE_INCONSISTENT');
    }
    for (const facility of result.data) {
      if (ids.has(facility.id)) throw new Error('FACILITY_PAGE_INCONSISTENT');
      ids.add(facility.id);
      data.push(facility);
    }
    if (data.length === total) return { data, meta:first };
  }
}

const collator = new Intl.Collator('vi', { sensitivity:'base', numeric:true });
export function unifiedFacilityResults(apiRows, previewRows, params) {
  const minPrice = params.get('demo_min_price') ?? '';
  const maxPrice = params.get('demo_max_price') ?? '';
  const priceFiltered = minPrice !== '' || maxPrice !== '';
  const source = params.get('source');
  const visibleApiRows = priceFiltered || source === 'preview' ? [] : apiRows;
  const operationalDemoIds = new Set(visibleApiRows
    .filter(row => row.data_classification === 'SYNTHETIC_GRADUATION_DEMO' && row.booking_eligibility === 'BOOKABLE')
    .map(row => row.external_key));
  const previews = filterDemoCatalog(previewRows.filter(row => !operationalDemoIds.has(row.id)), {
    q:params.get('q'), district:params.get('district'), minPrice, maxPrice,
  });
  const rows = [
    // The public list does not provide comparable hourly rates.
    ...visibleApiRows.map(facility => ({
      key:'api:'+facility.id, facility, detailPath:resultDetailPath(facility,params),
    })),
    ...(source === 'api' ? [] : previews).map(preview => ({
      key:'preview:'+preview.id, preview, detailPath:'/demo-catalog/'+preview.id,
      facility:{...preview, amenities:[], booking_eligibility:'PREVIEW_ONLY'},
    })),
  ];
  const sort = params.get('sort');
  if (sort === 'name_asc' || sort === 'name_desc') {
    const direction = sort === 'name_asc' ? 1 : -1;
    rows.sort((a,b) => direction*collator.compare(a.facility.name,b.facility.name) || collator.compare(a.key,b.key));
  }
  const requestedSize = Number(params.get('page_size') ?? 20);
  const size = Number.isInteger(requestedSize) && requestedSize > 0 && requestedSize <= 100 ? requestedSize : 20;
  const pages = Math.ceil(rows.length/size);
  const requestedPage = Number(params.get('page') ?? 1);
  const page = Math.min(Math.max(1,Number.isSafeInteger(requestedPage) ? requestedPage : 1),Math.max(1,pages));
  return { rows:rows.slice((page-1)*size,page*size), page, pages, total:rows.length, priceFiltered };
}
