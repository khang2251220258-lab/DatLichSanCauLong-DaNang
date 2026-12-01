import { Link, useParams, useSearchParams } from 'react-router';
import { AdminLayout } from './AdminShared';
import { useReliableAdminRead } from './useReliableAdminRead';
import { adminUserDetailResponse, adminUserListResponse } from '../../services/responseValidators';

export function AdminUserDetail(){const{id}=useParams(),read=useReliableAdminRead('/admin/users/'+encodeURIComponent(id),adminUserDetailResponse(id)),user=read.value?.data;return <AdminLayout><Link to="/admin/users">← Danh sách người dùng</Link>{read.loading?<p role="status">Đang tải người dùng…</p>:read.error?<p role="alert">Không thể tải người dùng hoặc tài khoản nằm ngoài phạm vi quản lý.</p>:<><h1>{user.full_name}</h1><dl className="af-detail-list"><div><dt>User ID</dt><dd>#{user.id}</dd></div><div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Số điện thoại</dt><dd>{user.phone||'Chưa cập nhật'}</dd></div><div><dt>Quyền</dt><dd>{user.capabilities.join(' + ')}</dd></div><div><dt>Trạng thái</dt><dd>{user.status}</dd></div><div><dt>Đăng nhập</dt><dd>{user.has_local_password?'Mật khẩu local':'Phương thức khác'}</dd></div>{user.status==='LOCKED'&&<div><dt>Lý do khóa</dt><dd>{user.locked_reason||'Không có lý do hiển thị'}</dd></div>}</dl><p>Thao tác khóa/mở khóa chưa được bật trong sprint này; không có API cấp ADMIN hoặc sửa quyền tùy ý.</p></>}</AdminLayout>}

// Correct page navigation without resetting the selected filters.
export function AdminUserListPage() {
  const [params,setParams]=useSearchParams(), page=Math.max(1,Number(params.get('page'))||1);
  const q=params.get('q')||'', status=params.get('status')||'', capability=params.get('capability')||'';
  const query=new URLSearchParams({page:String(page),page_size:'20'}); if(q)query.set('q',q);if(status)query.set('status',status);if(capability)query.set('capability',capability);
  const read=useReliableAdminRead('/admin/users?'+query,adminUserListResponse,{cache:true}), rows=read.value?.data||[], meta=read.value?.meta;
  const filter=(key,value)=>{
    const next=new URLSearchParams(params);
    if(value) next.set(key,value);
    else next.delete(key);
    next.set('page','1');
    setParams(next);
  };
  const turn=value=>{const next=new URLSearchParams(params);next.set('page',String(value));setParams(next)};
  return <AdminLayout><header className="workspace-home-heading"><span>QUẢN LÝ NGƯỜI DÙNG</span><h1>Customer và Owner</h1><p>Tra cứu tài khoản thuộc phạm vi quản lý. Tài khoản Admin không xuất hiện trong danh sách này.</p></header><section aria-label="Bộ lọc người dùng"><label>Tìm kiếm <input value={q} maxLength="200" onChange={e=>filter('q',e.target.value)} placeholder="Tên hoặc email"/></label><label>Trạng thái <select value={status} onChange={e=>filter('status',e.target.value)}><option value="">Tất cả</option><option>ACTIVE</option><option>LOCKED</option></select></label><label>Quyền <select value={capability} onChange={e=>filter('capability',e.target.value)}><option value="">Customer và Owner</option><option value="CUSTOMER">Customer</option><option value="OWNER">Owner</option></select></label></section>{read.loading?<p role="status">Đang tải người dùng…</p>:read.error?<p role="alert">Không thể tải danh sách người dùng.</p>:rows.length===0?<p>Không có người dùng phù hợp.</p>:<div className="af-table-frame"><table className="af-facility-table"><thead><tr><th>Người dùng</th><th>Quyền</th><th>Trạng thái</th><th><span className="sr-only">Thao tác</span></th></tr></thead><tbody>{rows.map(user=><tr key={user.id}><td data-label="Người dùng"><strong>{user.full_name}</strong><br/><span>{user.email}</span></td><td data-label="Quyền">{user.capabilities.join(' + ')}</td><td data-label="Trạng thái">{user.status}</td><td data-label="Thao tác" className="af-row-action"><Link to={`/admin/users/${user.id}`}>Xem chi tiết</Link></td></tr>)}</tbody></table></div>}{meta&&<nav className="af-pager" aria-label="Phân trang người dùng"><button disabled={meta.page<=1} onClick={()=>turn(meta.page-1)}>Trước</button><span>Trang {meta.page} · {meta.total} người dùng</span><button disabled={meta.page*meta.page_size>=meta.total} onClick={()=>turn(meta.page+1)}>Sau</button></nav>}</AdminLayout>;
}
