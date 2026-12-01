import { Link } from 'react-router';
import { AdminLayout, AdminPageHeader } from './AdminShared';
import '../workspace-dashboard.css';

const cards = [
  ['/admin/analytics', '▥', 'Thống kê', 'Theo dõi tài khoản, cơ sở và lượt đặt sân.', 'Phân tích'],
  ['/admin/facilities', '▦', 'Cơ sở', 'Theo dõi và kiểm duyệt hồ sơ cơ sở.', 'Kiểm duyệt'],
  ...(import.meta.env.VITE_EXCLUSIVE_ROLES === '1' ? [] : [['/admin/owner-requests', '✓', 'Yêu cầu chủ sân', 'Xét duyệt quyền Owner theo hồ sơ người dùng.', 'Xét duyệt']]),
  ['/admin/amenities', '✦', 'Tiện ích', 'Quản lý danh mục tiện ích dùng cho cơ sở.', 'Danh mục'],
  ['/admin/bookings', '▤', 'Hỗ trợ booking lịch sử', 'Tra cứu lịch sử và ghi nhận hỗ trợ đúng phạm vi Admin.', 'Vận hành'],
  ['/admin/users', '♙', 'Người dùng', 'Tìm kiếm hồ sơ Customer và Owner ở chế độ chỉ đọc.', 'Tra cứu'],
];

export function AdminDashboard() {
  return <AdminLayout><AdminPageHeader eyebrow="CHÀO MỪNG QUẢN TRỊ VIÊN" title="Tổng quan hệ thống" description="Điều phối cơ sở, tài khoản và hỗ trợ booking từ một không gian quản trị thống nhất."/>
    <section className="aui-dashboard-intro" aria-label="Phạm vi quản trị"><div><strong>Trung tâm điều hành</strong><p>Chọn một khu vực bên dưới để bắt đầu. Dashboard không hiển thị KPI khi chưa có nguồn dữ liệu tổng hợp được xác minh.</p></div><span>Quyền ADMIN</span></section>
    <div className="workspace-home-grid">{cards.map(([to,icon,title,description,label])=><Link key={to} to={to} className="workspace-home-card"><div className="aui-card-top"><span className="aui-card-icon" aria-hidden="true">{icon}</span><small>{label}</small></div><h2>{title}</h2><p>{description}</p><strong>Mở chức năng <span aria-hidden="true">→</span></strong></Link>)}</div>
  </AdminLayout>;
}
