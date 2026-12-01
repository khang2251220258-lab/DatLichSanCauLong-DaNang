import { Link } from 'react-router';
import { OwnerLayout, useOwnerApi } from './OwnerShared';
import '../workspace-dashboard.css';

const cards = [
  ['/owner/facilities', '⌂', 'Cơ sở của tôi', 'Quản lý thông tin, sân con, bảng giá, hình ảnh, tiện ích và liên hệ.', 'Cấu hình'],
  ['/owner/bookings', '▤', 'Đơn đặt sân', 'Theo dõi booking mới, xác nhận thủ công và xử lý vòng đời đặt sân.', 'Vận hành'],
  ['/owner/analytics', '▥', 'Thống kê vận hành', 'Xem tổng quan lịch đặt và hiệu suất các sân đang quản lý.', 'Phân tích'],
];

export function OwnerDashboard() {
  const { user } = useOwnerApi();
  return <OwnerLayout><header className="workspace-home-heading owner-home-heading"><span>KHÔNG GIAN CHỦ SÂN</span><h1>Tổng quan quản lý</h1><p>Xin chào {user?.full_name || 'Chủ sân'}. Chọn khu vực cần xử lý; quyền sở hữu và mọi thao tác vẫn được backend kiểm tra.</p></header>
    <section className="owner-home-intro" aria-label="Phạm vi vận hành"><div><strong>Trung tâm vận hành cơ sở</strong><p>Cấu hình sân, xử lý booking và xem số liệu đã được API xác minh từ cùng một workspace.</p></div><span>Quyền OWNER</span></section>
    <div className="workspace-home-grid owner-home-grid">{cards.map(([to,icon,title,description,label])=><Link key={to} to={to} className="workspace-home-card"><div className="owner-home-card-top"><span aria-hidden="true">{icon}</span><small>{label}</small></div><h2>{title}</h2><p>{description}</p><strong>Mở chức năng <span aria-hidden="true">→</span></strong></Link>)}</div>
  </OwnerLayout>;
}
