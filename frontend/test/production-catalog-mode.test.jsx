import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, test, vi } from 'vitest';
import { AppRoutes } from '../src/routes/AppRoutes';
import { AuthProvider } from '../src/features/auth/AuthContext';
import {
  API_ONLY_CATALOG, HYBRID_DEMO_CATALOG, resolvePublicCatalogMode,
} from '../src/config/publicCatalog';
import { DIRECT_OWNER_CONTACT, resolveBookingV3Variant } from '../src/config/bookingFlow';
import { resolvePublicCatalogOnly } from '../src/config/runtimeMode';

describe('production public catalog mode', () => {
  test('production frontend requires the Direct Owner Contact variant', () => {
    expect(resolveBookingV3Variant({ PROD: true, VITE_PUBLIC_CATALOG_ONLY: '0', VITE_BOOKING_V3_FLOW_VARIANT: DIRECT_OWNER_CONTACT })).toBe(DIRECT_OWNER_CONTACT);
    expect(() => resolveBookingV3Variant({ PROD: true, VITE_PUBLIC_CATALOG_ONLY: '0' })).toThrow('BOOKING_V3_FRONTEND_VARIANT_REQUIRED');
    expect(() => resolveBookingV3Variant({ PROD: true, VITE_PUBLIC_CATALOG_ONLY: '0', VITE_BOOKING_V3_FLOW_VARIANT: 'VIETQR_RECONCILIATION' })).toThrow('BOOKING_V3_FRONTEND_VARIANT_REQUIRED');
  });
  test('public-only mode is explicit, rejects invalid values, and does not require Booking V3', () => {
    expect(resolvePublicCatalogOnly({ VITE_PUBLIC_CATALOG_ONLY: '1' })).toBe(true);
    expect(resolvePublicCatalogOnly({ VITE_PUBLIC_CATALOG_ONLY: '0' })).toBe(false);
    expect(() => resolvePublicCatalogOnly({ PROD: true })).toThrow('PUBLIC_CATALOG_ONLY_REQUIRED');
    expect(() => resolvePublicCatalogOnly({ PROD: true, VITE_PUBLIC_CATALOG_ONLY: '' })).toThrow('PUBLIC_CATALOG_ONLY_REQUIRED');
    expect(() => resolvePublicCatalogOnly({ VITE_PUBLIC_CATALOG_ONLY: 'true' })).toThrow('PUBLIC_CATALOG_ONLY_INVALID');
    expect(resolveBookingV3Variant({ PROD: true, VITE_PUBLIC_CATALOG_ONLY: '1' })).toBeNull();
  });
  test('production requires an explicit accepted mode and api-only is supported', () => {
    expect(resolvePublicCatalogMode({ PROD: true, VITE_PUBLIC_CATALOG_MODE: API_ONLY_CATALOG })).toBe(API_ONLY_CATALOG);
    expect(resolvePublicCatalogMode({ PROD: true, VITE_PUBLIC_CATALOG_MODE: HYBRID_DEMO_CATALOG })).toBe(HYBRID_DEMO_CATALOG);
    expect(() => resolvePublicCatalogMode({ PROD: true })).toThrow('PUBLIC_CATALOG_MODE_REQUIRED');
    expect(() => resolvePublicCatalogMode({ PROD: true, VITE_PUBLIC_CATALOG_MODE: 'fallback-demo' })).toThrow('PUBLIC_CATALOG_MODE_REQUIRED');
  });

  test('development defaults to hybrid but invalid explicit values fail closed', () => {
    expect(resolvePublicCatalogMode({ DEV: true })).toBe(HYBRID_DEMO_CATALOG);
    expect(() => resolvePublicCatalogMode({ DEV: true, VITE_PUBLIC_CATALOG_MODE: 'api-with-fallback' })).toThrow('PUBLIC_CATALOG_MODE_INVALID');
  });

  test('api-only does not load preview listing or render local price filters', async () => {
    vi.stubGlobal('fetch', vi.fn(url => Promise.resolve(String(url).includes('/auth/session')
      ? new Response(null,{status:401})
      : new Response(JSON.stringify({data:[],meta:{page:1,page_size:20,total:0}}),{status:200}))));
    render(<MemoryRouter initialEntries={['/facilities']}><AuthProvider><AppRoutes catalogModeEnabled={false}/></AuthProvider></MemoryRouter>);
    expect(await screen.findByRole('heading',{name:'Không tìm thấy sân phù hợp'})).toBeTruthy();
    expect(screen.queryByLabelText('Giá tối thiểu')).toBeNull();
    expect(screen.queryByText(/Cơ sở mô phỏng chỉ để xem/u)).toBeNull();
  });

  test('api-only does not mount demo catalog routes', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code: 'SESSION_EXPIRED' } }), { status: 401 }))));
    render(<MemoryRouter initialEntries={['/demo-catalog/DEMO-FAC-005']}><AuthProvider><AppRoutes catalogModeEnabled={false} /></AuthProvider></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Không tìm thấy trang' })).toBeTruthy();
    expect(screen.queryByText(/DEMO-FAC-005/u)).toBeNull();
  });

  test('public-only does not mount login or booking routes', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code: 'SESSION_EXPIRED' } }), { status: 401 }))));
    render(<MemoryRouter initialEntries={['/bookings']}><AuthProvider><AppRoutes catalogModeEnabled={false} publicCatalogOnly /></AuthProvider></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Không tìm thấy trang' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Về danh sách sân' })).toBeTruthy();
  });

  test('public-only renders a verified-catalog empty state without demo fallback or booking mode', async () => {
    vi.stubGlobal('fetch', vi.fn(input => {
      const path = new URL(input).pathname;
      if (path.endsWith('/auth/session')) return Promise.resolve(new Response(JSON.stringify({ error: { code: 'SESSION_EXPIRED' } }), { status: 401 }));
      return Promise.resolve(new Response(JSON.stringify({ data: [], meta: {
        server_time: '2030-01-01T00:00:00.000Z', page: 1, page_size: 20, total: 0,
      } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }));
    render(<MemoryRouter initialEntries={['/facilities']}><AuthProvider><AppRoutes catalogModeEnabled={false} publicCatalogOnly /></AuthProvider></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Chưa có sân đã xác minh' })).toBeTruthy();
    expect(screen.getByText(/thông tin và quyền công khai được xác minh/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đặt lịch cố định' })).toBeNull();
    expect(screen.queryByText(/Dữ liệu mô phỏng phục vụ đồ án/u)).toBeNull();
  });
});
