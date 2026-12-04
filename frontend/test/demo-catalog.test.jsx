import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, test, vi } from 'vitest';
import { DemoCatalogCard, DemoCatalogDetail, DemoCatalogList } from '../src/features/facilities/DemoCatalog';
import { filterDemoCatalog } from '../src/features/facilities/demoCatalogRules';
import { catalogBeforePublicCutover, cutoverMappingForDemoId, demoCutoverForEnvironment, verifiedCutoverIds } from '../src/features/facilities/demoCatalogCutover';
import demoCatalog from '../src/generated/demoCatalog.json';
import cutover from '../src/generated/demoCatalogCutover.json';
vi.mock('../src/features/auth/useAuth',()=>({useAuth:()=>({status:'guest'})}));

test('local UAT retains all 50 previews and does not resolve the historical Facility 6 mapping',()=>{
  const local = demoCutoverForEnvironment(cutover,{DEV:true,VITE_PHASE12_LOCAL_UAT:'1'});
  const previews = catalogBeforePublicCutover(demoCatalog,local);
  expect(previews).toHaveLength(50);
  expect(new Set(previews.map(row=>row.name)).size).toBe(50);
  expect(previews.map(row=>row.name)).toEqual(Array.from({length:50},(_,index)=>`Sân cầu lông Đà Nẵng ${String(index+1).padStart(2,'0')}`));
  expect(previews.reduce((sum,row)=>sum+row.courts,0)).toBe(173);
  expect(previews.every(row=>row.booking_enabled===false)).toBe(true);
  expect(cutoverMappingForDemoId(local,'DEMO-FAC-005')).toBeNull();
  expect(demoCutoverForEnvironment(cutover,{DEV:false,VITE_PHASE12_LOCAL_UAT:'1'})).toBe(cutover);
});

test('offline catalog preserves the remaining synthetic facilities after verified cutover',()=>{
  render(<MemoryRouter initialEntries={['/demo-catalog']}><Routes><Route path="/demo-catalog" element={<DemoCatalogList/>}/></Routes></MemoryRouter>);
  expect(screen.getByText('49 cơ sở')).toBeTruthy();expect(screen.getByText(/171 sân con dự kiến/)).toBeTruthy();
  expect(screen.getAllByRole('link',{name:'Xem thông tin cơ sở'})).toHaveLength(9);
  fireEvent.change(screen.getByLabelText('Tìm kiếm'),{target:{value:'Đà Nẵng 50'}});
  expect(screen.getAllByRole('link',{name:'Xem thông tin cơ sở'})).toHaveLength(1);
});
test('unverified addresses remain labelled and booking is disabled in detail',()=>{
  render(<MemoryRouter initialEntries={['/demo-catalog/DEMO-FAC-006']}><Routes><Route path="/demo-catalog/:demo_id" element={<DemoCatalogDetail/>}/></Routes></MemoryRouter>);
  expect(screen.getByRole('heading',{name:'Sân cầu lông Đà Nẵng 06'})).toBeTruthy();
  expect(screen.getByText('Chưa xác minh')).toBeTruthy();expect(screen.getByRole('button',{name:'Đặt sân'}).disabled).toBe(true);expect(screen.getByText('Cơ sở này chưa được xác minh để nhận đặt sân.')).toBeTruthy();
});
test('demo card lazy-loads its illustration and falls back safely when the asset fails',()=>{
  const row={id:'DEMO-FAC-001',name:'Cơ sở mô phỏng',address:'Địa chỉ mô phỏng',district:'Phường Hải Châu',courts:2,opening_time:'06:00',closing_time:'22:00',hourly_price_vnd:80000};
  render(<MemoryRouter><DemoCatalogCard row={row}/></MemoryRouter>);
  const image=screen.getByRole('img',{name:'Ảnh minh họa cho Cơ sở mô phỏng'});
  expect(image.getAttribute('loading')).toBe('lazy');
  fireEvent.error(image);
  expect(screen.getByRole('img',{name:'Chưa có ảnh sân cầu lông'})).toBeTruthy();
  expect(screen.getByText('Chưa có ảnh')).toBeTruthy();
});
test('filter never promotes missing district data',()=>{expect(filterDemoCatalog([{name:'A',address:'B',district:null}],{district:'Phường An Hải'})).toEqual([])});
test('filter supports name, address, verified area and inclusive price boundaries',()=>{const rows=[{name:'Demo A',address:'12 Hải Châu',district:'Phường Hải Châu',hourly_price_vnd:80000},{name:'Demo B',address:'34 Sơn Trà',district:'Phường An Hải',hourly_price_vnd:100000}];expect(filterDemoCatalog(rows,{q:'hải châu',district:'Phường Hải Châu',minPrice:'80000',maxPrice:'80000'})).toEqual([rows[0]]);expect(filterDemoCatalog(rows,{minPrice:'90000'})).toEqual([rows[1]])});
const verifiedCutover = records => ({version:2,dataset_sha256:'2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08',verified:true,verification_mode:'GUARDED_READ_ONLY_AND_PUBLIC_API',import_approval_id:'43c5671d-6e34-41e5-868c-5b2d39d7a0a0',verified_at:'2026-11-06T00:00:00.000Z',records:records.map(row=>({...row,database_status:'ACTIVE',public_active_verified:true,public_list_verified:true,public_detail_verified:true}))});
test('cutover hides only exact IDs with verified public ACTIVE provenance',()=>{const rows=[{id:'DEMO-FAC-001'},{id:'DEMO-FAC-002'}],cutover=verifiedCutover([{demo_id:'DEMO-FAC-001',facility_id:'51'}]);expect(catalogBeforePublicCutover(rows,cutover)).toEqual([rows[1]]);expect([...verifiedCutoverIds(cutover)]).toEqual(['DEMO-FAC-001']);expect(cutoverMappingForDemoId(cutover,'DEMO-FAC-001')).toBe('51')});
test('invalid, stale or conflicting cutover fails open and preserves catalog',()=>{const rows=[{id:'DEMO-FAC-001'}],base={...verifiedCutover([{demo_id:'DEMO-FAC-001',facility_id:'51'}]),dataset_sha256:'wrong'};expect(catalogBeforePublicCutover(rows,base)).toEqual(rows);const duplicate=verifiedCutover([{demo_id:'DEMO-FAC-001',facility_id:'51'},{demo_id:'DEMO-FAC-001',facility_id:'52'}]);expect(catalogBeforePublicCutover(rows,duplicate)).toEqual(rows)});
test('exact subset cutover preserves seven excluded demo cards',()=>{const excluded=new Set([6,19,20,36,44,46,48]),rows=Array.from({length:50},(_,index)=>({id:`DEMO-FAC-${String(index+1).padStart(3,'0')}`})),records=rows.filter((_,index)=>!excluded.has(index+1)).map((row,index)=>({demo_id:row.id,facility_id:String(index+100)}));const remaining=catalogBeforePublicCutover(rows,verifiedCutover(records));expect(remaining.map(row=>row.id)).toEqual(['DEMO-FAC-006','DEMO-FAC-019','DEMO-FAC-020','DEMO-FAC-036','DEMO-FAC-044','DEMO-FAC-046','DEMO-FAC-048'])});
test('three of five verified mappings hide only those exact demo records',()=>{const rows=['005','002','007','004','018'].map(id=>({id:`DEMO-FAC-${id}`}));const cutover=verifiedCutover([{demo_id:'DEMO-FAC-005',facility_id:'6'},{demo_id:'DEMO-FAC-002',facility_id:'3'},{demo_id:'DEMO-FAC-007',facility_id:'7'}]);expect(catalogBeforePublicCutover(rows,cutover).map(row=>row.id)).toEqual(['DEMO-FAC-004','DEMO-FAC-018'])});
test('verified demo detail redirects to exact API facility route',()=>{const cutover=verifiedCutover([{demo_id:'DEMO-FAC-005',facility_id:'6'}]);render(<MemoryRouter initialEntries={['/demo-catalog/DEMO-FAC-005']}><Routes><Route path="/demo-catalog/:demo_id" element={<DemoCatalogDetail cutoverData={cutover}/>}/><Route path="/facilities/:facility_id" element={<p>API facility 6</p>}/></Routes></MemoryRouter>);expect(screen.getByText('API facility 6')).toBeTruthy()});
