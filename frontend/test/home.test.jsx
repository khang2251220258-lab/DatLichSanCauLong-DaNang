import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { AppRoutes } from '../src/routes/AppRoutes';
import { addDays, localSearchDate } from '../src/features/facilities/guestSearch';
import districts from '../src/generated/districts.json';

const ok = data => new Response(JSON.stringify({ data, meta: { server_time: '2026-10-21T00:00:00Z' } }), { status: 200 });
function setup({ capabilities = null, sessionFailure = false } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, options) => {
    const parsed = new URL(url);
    calls.push(parsed);
    expect(options.method).toBe('GET');
    if (parsed.pathname.endsWith('/auth/session')) {
      return Promise.resolve(sessionFailure
        ? new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE' } }), { status: 503 })
        : capabilities ? ok({ user: { full_name: 'Tên thật fixture', capabilities }, csrf_token: 'test' })
          : new Response(JSON.stringify({ error: { code: 'SESSION_EXPIRED' } }), { status: 401 }));
    }
    return Promise.reject(new Error('Home must not fetch facility showcase data.'));
  }));
  return calls;
}
function Location() {
  const location = useLocation();
  return <output data-testid="home-location">{location.pathname + location.search}</output>;
}

it.each(['desktop header','mobile menu','footer'])('opens the unfiltered facility list from the %s', async source => {
  setup();
  mount();
  expect((await screen.findByRole('link', {name:'Đăng nhập'})).getAttribute('href')).toBe('/login');
  expect(screen.getByRole('link', {name:'Đăng ký'}).getAttribute('href')).toBe('/register');
  if (source === 'mobile menu') {
    fireEvent.click(screen.getByRole('button', {name:'Mở menu'}));
    expect(screen.getByRole('button', {name:'Đóng menu'}).getAttribute('aria-expanded')).toBe('true');
  }
  const region = source === 'footer'
    ? screen.getByRole('contentinfo')
    : screen.getByRole('navigation', {name:'Điều hướng chính'});
  const link = within(region).getByRole('link', {name:'Tìm sân'});
  expect(link.getAttribute('href')).toBe('/facilities');
  fireEvent.click(link);
  await waitFor(() => expect(screen.getByTestId('home-location').textContent).toBe('/facilities'));
  const listingNav = await screen.findByRole('navigation', {name:'Điều hướng chính'});
  expect(within(listingNav).getByRole('link', {name:'Tìm sân'}).getAttribute('aria-current')).toBe('page');
});

it.each([
  ['CUSTOMER','Lịch đặt sân','/bookings'],
  ['OWNER','Quản lý đặt sân','/owner/bookings'],
  ['ADMIN','Quản lý cơ sở','/admin/facilities'],
])('preserves authenticated %s navigation and notifications', async (role, label, href) => {
  setup({capabilities:[role]});
  mount();
  const nav = await screen.findByRole('navigation', {name:'Điều hướng chính'});
  expect((await within(nav).findByRole('link', {name:label})).getAttribute('href')).toBe(href);
  const footerNav = screen.getByRole('navigation', {name:'Khám phá'});
  expect(within(footerNav).queryByRole('link', {name:'Lịch đặt sân'})?.getAttribute('href') ?? null).toBe(role === 'CUSTOMER' ? '/bookings' : null);
  expect(screen.queryByRole('link', {name:'Đăng nhập'})).toBeNull();
  fireEvent.click(screen.getByRole('button', {name:/Tên thật fixture/u}));
  expect(screen.getByRole('menuitem', {name:'Thông báo'}).getAttribute('href')).toBe('/notifications');
  expect(screen.getByRole('menuitem', {name:'Đăng xuất'})).toBeTruthy();
});
function mount() {
  render(<MemoryRouter initialEntries={['/']}><AuthProvider><Location /><AppRoutes /></AuthProvider></MemoryRouter>);
}

it('renders the search form without fetching facilities', async () => {
  const calls = setup();
  mount();
  await screen.findByRole('heading', { name: /Tìm sân cầu lông/i });
  expect(screen.getByLabelText('Tên sân hoặc cơ sở')).toBeTruthy();
  expect(screen.getByLabelText('Khu vực')).toBeTruthy();
  expect(screen.getByLabelText('Ngày chơi')).toBeTruthy();
  expect(screen.getByLabelText('Giờ bắt đầu')).toBeTruthy();
  expect(screen.getByLabelText('Giờ kết thúc')).toBeTruthy();
  expect(screen.getByText(/Tìm kiếm theo khu vực, ngày chơi và khung giờ/)).toBeTruthy();
  expect(document.querySelector('.home-search-section')).toBeTruthy();
  expect(document.querySelector('.home-search')).toBeTruthy();
  expect(screen.queryByRole('img')).toBeNull();
  expect(calls.filter(call => call.pathname.endsWith('/facilities'))).toHaveLength(0);
  expect(screen.queryByText(/danh mục xem trước được gắn nhãn|Dữ liệu sân hiện tại được mô phỏng/i)).toBeNull();
  expect(within(screen.getByRole('contentinfo')).getByText('Một số cơ sở sử dụng dữ liệu và ảnh minh họa. Yêu cầu đặt sân mô phỏng không giữ sân ngoài thực tế.')).toBeTruthy();
  expect(within(screen.getByRole('contentinfo')).getByText(/Người chơi gửi yêu cầu đặt sân trực tuyến/)).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Tìm theo khu vực' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Một số cơ sở mô phỏng nổi bật' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Ba bước để gửi yêu cầu đặt sân' })).toBeNull();
  const footer = within(screen.getByRole('contentinfo'));
  expect(footer.getByRole('link', {name:'Đặt lịch cố định'}).getAttribute('href')).toBe('/facilities?mode=recurring');
  expect(footer.queryByRole('link', {name:'Lịch đặt sân'})).toBeNull();
  expect(footer.getByRole('link', {name:'khang_2251220258@dau.edu.vn'}).getAttribute('href')).toBe('mailto:khang_2251220258@dau.edu.vn');
  expect(footer.getAllByRole('link', {name:'0965 175 147'}).map(link => link.getAttribute('href'))).toEqual(['tel:0965175147','https://zalo.me/0965175147']);
  const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
  expect(within(nav).getByText('Trang chủ').getAttribute('aria-current')).toBe('page');
});

it('submits normalized supported query parameters into the existing Facility List route', async () => {
  const searchDate = addDays(localSearchDate(), 1);
  setup();
  mount();
  await screen.findByRole('heading', { name: /Tìm sân cầu lông/i });
  fireEvent.change(screen.getByLabelText('Tên sân hoặc cơ sở'), { target: { value: '  Sân A  ' } });
  fireEvent.change(screen.getByLabelText('Khu vực'), { target: { value: districts[25] } });
  fireEvent.change(screen.getByLabelText('Ngày chơi'), { target: { value: searchDate } });
  fireEvent.change(screen.getByLabelText('Giờ bắt đầu'), { target: { value: '18:00' } });
  fireEvent.change(screen.getByLabelText('Giờ kết thúc'), { target: { value: '19:00' } });
  fireEvent.click(screen.getByRole('button', { name: /Tìm sân/i }));
  await waitFor(() => {
    const location = new URL(screen.getByTestId('home-location').textContent, 'http://app.local');
    expect(location.pathname).toBe('/facilities');
    expect(location.searchParams.get('q')).toBe('Sân A');
    expect(location.searchParams.get('district')).toBe(districts[25]);
    expect(location.searchParams.get('date')).toBe(searchDate);
    expect(location.searchParams.get('start_time')).toBe('18:00');
    expect(location.searchParams.get('end_time')).toBe('19:00');
  });
});

it('supports Enter submit and omits empty keyword and district values', async () => {
  setup();
  mount();
  await screen.findByRole('heading', { name: /Tìm sân cầu lông/i });
  fireEvent.submit(screen.getByRole('button', { name: /Tìm sân/i }).closest('form'));
  await waitFor(() => {
    const location = new URL(screen.getByTestId('home-location').textContent, 'http://app.local');
    expect(location.pathname).toBe('/facilities');
    expect(location.searchParams.has('q')).toBe(false);
    expect(location.searchParams.has('district')).toBe(false);
    expect(location.searchParams.has('date')).toBe(false);
    expect(location.searchParams.has('start_time')).toBe(false);
    expect(location.searchParams.has('end_time')).toBe(false);
  });
});

it('rejects an invalid time range before navigation', async () => {
  setup();
  mount();
  await screen.findByRole('heading', { name: /Tìm sân cầu lông/i });
  fireEvent.change(screen.getByLabelText('Giờ kết thúc'), { target: { value: '18:00' } });
  fireEvent.click(screen.getByRole('button', { name: /Tìm sân/i }));
  expect((await screen.findByRole('alert')).textContent).toContain('30 phút');
  expect(screen.getByTestId('home-location').textContent).toBe('/');
});

it('clears all search filters locally and preserves public header session states', async () => {
  setup({ sessionFailure: true });
  mount();
  await screen.findByRole('heading', { name: /Tìm sân cầu lông/i });
  fireEvent.change(screen.getByLabelText('Tên sân hoặc cơ sở'), { target: { value: 'Sân cần xóa' } });
  fireEvent.change(screen.getByLabelText('Khu vực'), { target: { value: districts[4] } });
  fireEvent.change(screen.getByLabelText('Giờ bắt đầu'), { target: { value: '08:00' } });
  fireEvent.change(screen.getByLabelText('Giờ kết thúc'), { target: { value: '09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
  expect(screen.getByLabelText('Tên sân hoặc cơ sở').value).toBe('');
  expect(screen.getByLabelText('Khu vực').value).toBe('');
  expect(screen.getByLabelText('Giờ bắt đầu').value).toBe('');
  expect(screen.getByLabelText('Giờ kết thúc').value).toBe('');
  expect(screen.getByTestId('home-location').textContent).toBe('/');
  expect(screen.getByText('Chưa thể kiểm tra phiên')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Đăng nhập' })).toBeNull();
});
