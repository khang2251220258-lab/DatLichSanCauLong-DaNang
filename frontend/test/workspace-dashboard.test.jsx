import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { AppRoutes } from '../src/routes/AppRoutes';
import { AdminLayout } from '../src/features/admin/AdminShared';

const response = user => new Response(JSON.stringify({data:{user,csrf_token:'c'.repeat(64)},meta:{server_time:'2026-11-10T00:00:00.000Z'}}),{status:200,headers:{'Content-Type':'application/json'}});
const mount = (path,user) => {
  vi.stubGlobal('fetch',vi.fn(async url => {
    if(new URL(url).pathname.endsWith('/auth/session'))return response(user);
    throw new Error(`Unexpected request ${url}`);
  }));
  return render(<MemoryRouter initialEntries={[path]}><AuthProvider><AppRoutes/></AuthProvider></MemoryRouter>);
};
afterEach(()=>vi.unstubAllGlobals());

describe('workspace dashboards',()=>{
  it('Owner dashboard exposes only existing Owner destinations without API reads',async()=>{
    mount('/owner',{id:'3',full_name:'Owner',email:'owner@example.invalid',status:'ACTIVE',role:'CUSTOMER',capabilities:['CUSTOMER','OWNER'],has_password:true});
    expect(await screen.findByRole('heading',{name:'Tổng quan quản lý'})).toBeTruthy();
    const main=screen.getByRole('main');
    expect(within(main).getByRole('link',{name:/Cơ sở của tôi/}).getAttribute('href')).toBe('/owner/facilities');
    expect(within(main).getByRole('link',{name:/Đơn đặt sân/}).getAttribute('href')).toBe('/owner/bookings');
    expect(within(main).getByRole('link',{name:/Thống kê vận hành/}).getAttribute('href')).toBe('/owner/analytics');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('Owner workspace menu exposes explicit mobile open and close state',async()=>{
    mount('/owner',{id:'3',full_name:'Owner',email:'owner@example.invalid',status:'ACTIVE',role:'CUSTOMER',capabilities:['CUSTOMER','OWNER'],has_password:true});
    await screen.findByRole('heading',{name:'Tổng quan quản lý'});
    const toggle=screen.getByRole('button',{name:'Mở menu'}),nav=screen.getByRole('navigation',{name:'Quản lý chủ sân'});
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(nav.getAttribute('data-open')).toBe('false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button',{name:'Đóng menu'}).getAttribute('aria-expanded')).toBe('true');
    expect(nav.getAttribute('data-open')).toBe('true');
  });
  it('Admin dashboard exposes the implemented modules without business reads',async()=>{
    mount('/admin',{id:'1',full_name:'Admin',email:'admin@example.invalid',status:'ACTIVE',role:'ADMIN',capabilities:['ADMIN'],has_password:true});
    expect(await screen.findByRole('heading',{name:'Tổng quan hệ thống'})).toBeTruthy();
    const main=screen.getByRole('main');
    for(const name of ['Cơ sở','Yêu cầu chủ sân','Tiện ích','Hỗ trợ booking','Người dùng'])expect(within(main).getByRole('link',{name:new RegExp(name)})).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('capability guards block cross-role dashboard access',async()=>{
    mount('/admin',{id:'3',full_name:'Owner',email:'owner@example.invalid',status:'ACTIVE',role:'CUSTOMER',capabilities:['CUSTOMER','OWNER'],has_password:true});
    expect(await screen.findByText('Không có quyền truy cập')).toBeTruthy();
    expect(screen.queryByRole('heading',{name:'Tổng quan hệ thống'})).toBeNull();
  });
  it.each(['/admin/users','/admin/users/3'])('Admin sidebar exposes Users and keeps it active at %s',async path=>{
    const admin={id:'1',full_name:'Admin',email:'admin@example.invalid',status:'ACTIVE',role:'ADMIN',capabilities:['ADMIN'],has_password:true};
    vi.stubGlobal('fetch',vi.fn(async url => {
      if(new URL(url).pathname.endsWith('/auth/session'))return response(admin);
      throw new Error(`Unexpected request ${url}`);
    }));
    render(<MemoryRouter initialEntries={[path]}><AuthProvider><AdminLayout><p>Admin content</p></AdminLayout></AuthProvider></MemoryRouter>);
    const users=within(await screen.findByRole('navigation')).getByRole('link',{name:'Người dùng'});
    expect(users.getAttribute('href')).toBe('/admin/users');
    expect(users.getAttribute('aria-current')).toBe('page');
  });
});
