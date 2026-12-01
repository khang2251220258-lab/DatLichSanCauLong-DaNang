import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { AdminAccountActions, AdminCreateForm } from '../src/features/admin/AdminManagementActions';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/features/auth/useAuth', () => ({ useAuth: () => ({request}) }));

it('requires explicit confirmation and refreshes the account after locking', async () => {
  request.mockResolvedValue({data:{id:'3'}});
  const refresh = vi.fn().mockResolvedValue({});
  render(<MemoryRouter><AdminAccountActions user={{id:'3',full_name:'Demo',status:'ACTIVE'}} refresh={refresh} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button',{name:/Kh.a t.i kho.n/}));
  expect(request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox',{name:/L. do/}),{target:{value:'Offline regression'}});
  fireEvent.click(screen.getByRole('button',{name:/X.c nh.n/}));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(request).toHaveBeenCalledWith('/admin/users/3/lock',expect.objectContaining({method:'POST',body:{reason:'Offline regression'}}));
});


it('submits Owner provisioning through the Admin account form', async () => {
  request.mockClear();
  request.mockResolvedValue({data:{id:'4'}});
  render(<MemoryRouter><AdminCreateForm refresh={vi.fn()} /></MemoryRouter>);
  const form = screen.getByRole('button',{name:'Tạo tài khoản'}).closest('form');
  const details = form.closest('details');
  details.open = true;
  fireEvent.click(screen.getByRole('button', {name:'Hủy'}));
  expect(details.open).toBe(false);
  expect(request).not.toHaveBeenCalled();
  details.open = true;
  expect(screen.getByLabelText('Vai trò')).toBe(form.elements.namedItem('role'));
  fireEvent.change(form.elements.namedItem('role'),{target:{value:'OWNER'}});
  fireEvent.change(form.elements.namedItem('full_name'),{target:{value:'Owner Demo'}});
  fireEvent.change(form.elements.namedItem('email'),{target:{value:'owner@example.invalid'}});
  fireEvent.change(form.elements.namedItem('password'),{target:{value:'fixturePassword01'}});
  fireEvent.submit(form);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/admin/users',expect.objectContaining({
    method:'POST',body:expect.objectContaining({role:'OWNER',email:'owner@example.invalid'}),
  })));
});
