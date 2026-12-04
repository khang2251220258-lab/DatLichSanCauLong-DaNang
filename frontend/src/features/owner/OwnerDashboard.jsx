import { Link } from 'react-router';
import { OwnerLayout, useOwnerApi } from './OwnerShared';
import '../workspace-dashboard.css';

const cards = [
  ['/owner/facilities', '⌂', 'Cơ sở của tôi', 'Quản lý thông tin, sân con, bảng giá, hình ảnh, tiện ích và liên hệ.', 'Cấu hình'],
  ['/owner/bookings', '▤', 'Đơn đặt sân', 'Theo dõi yêu cầu mới, xác nhận và quản lý các lượt đặt sân.', 'Vận hành'],
  ['/owner/analytics', '▥', 'Thống kê vận hành', 'Xem tổng quan lịch đặt và hiệu suất các sân đang quản lý.', 'Phân tích'],
];

export function OwnerDashboard() {
  const { user } = useOwnerApi();
  return <OwnerLayout><header className="workspace-home-heading owner-home-heading"><span>KHÔNG GIAN CHỦ SÂN</span><h1>Tổng quan quản lý</h1><p>Xin chào {user?.full_name || 'Chủ sân'}. Chọn mục bạn muốn quản lý.</p></header>
    <section className="owner-home-intro" aria-label="Phạm vi vận hành"><div><strong>Trung tâm vận hành cơ sở</strong><p>Cấu hình sân, xử lý yêu cầu đặt sân và xem thống kê.</p></div><span>Vai trò chủ sân</span></section>
    <div className="workspace-home-grid owner-home-grid">{cards.map(([to,icon,title,description,label])=><Link key={to} to={to} className="workspace-home-card"><div className="owner-home-card-top"><span aria-hidden="true">{icon}</span><small>{label}</small></div><h2>{title}</h2><p>{description}</p><strong>Mở chức năng <span aria-hidden="true">→</span></strong></Link>)}</div>
  </OwnerLayout>;
}
