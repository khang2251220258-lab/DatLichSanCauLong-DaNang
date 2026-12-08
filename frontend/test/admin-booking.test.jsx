import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { AppRoutes } from '../src/routes/AppRoutes';

const admin = { id: '9', full_name: 'Admin', capabilities: ['ADMIN'] };
function mount(path) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async url => {
    const pathname = new URL(url).pathname;
    calls.push(pathname);
    if (!pathname.endsWith('/auth/session')) throw new Error('Unexpected request: ' + pathname);
    return new Response(JSON.stringify({
      data: { user: admin, csrf_token: 'c'.repeat(64) },
      meta: { server_time: '2030-01-01T00:00:00.000Z' },
    }));
  }));
  render(<MemoryRouter initialEntries={[path]}><AuthProvider><AppRoutes /></AuthProvider></MemoryRouter>);
  return calls;
}

it.each(['/admin/bookings', '/admin/bookings/50'])('uses the existing not-found page for %s', async path => {
  const calls = mount(path);
  expect(await screen.findByRole('heading', { name: 'Không tìm thấy trang' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Về đăng nhập' }).getAttribute('href')).toBe('/login');
  expect(calls.some(pathname => pathname.includes('/admin/bookings'))).toBe(false);
});

it('keeps the current Admin links in the sidebar and dashboard', async () => {
  mount('/admin');
  await screen.findByRole('heading', { name: 'Tổng quan hệ thống' });
  const menu = screen.getByRole('button', { name: 'Mở menu' });
  fireEvent.click(menu);
  expect(menu.getAttribute('aria-expanded')).toBe('true');
  const nav = screen.getByRole('navigation', { name: 'Điều hướng quản trị' });
  const links = [...screen.getAllByRole('link')];
  for (const path of ['/admin/analytics', '/admin/facilities', '/admin/amenities', '/admin/users']) {
    expect(within(nav).getAllByRole('link').some(link => link.getAttribute('href') === path)).toBe(true);
    expect(links.some(link => !nav.contains(link) && link.getAttribute('href') === path)).toBe(true);
  }
  expect(links.some(link => link.getAttribute('href')?.startsWith('/admin/bookings'))).toBe(false);
  fireEvent.click(menu);
  expect(menu.getAttribute('aria-expanded')).toBe('false');
});
