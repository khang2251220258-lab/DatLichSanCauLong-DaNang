import { useMemo, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import catalog from '../../generated/demoCatalog.json';
import verifiedDemoCutover from '../../generated/demoCatalogCutover.json';
import { Header, Footer } from './PublicLayout';
import { filterDemoCatalog } from './demoCatalogRules';
import { catalogBeforePublicCutover, cutoverMappingForDemoId, demoCutoverForEnvironment } from './demoCatalogCutover';
import { illustrationForDemoId } from './demoFacilityIllustrations';
import './demoCatalog.css';
import './demoCatalogMain.css';
import './detail.css';
import '../home/home.css';

const PAGE_SIZE = 9;
const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ/giờ';
function DemoIllustration({ illustration, name, eager = false }) {
  const [failed, setFailed] = useState(false);
  if (!illustration || failed) return <div className="demo-placeholder" role="img" aria-label="Chưa có ảnh sân cầu lông"><span>🏸</span><small>Chưa có ảnh</small></div>;
  return <img src={illustration.path} alt={`Ảnh minh họa cho ${name}`} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(true)}/>;
}
export function DemoCatalogCard({ row }) {
  const illustration = illustrationForDemoId(row.id);
  return <article className="demo-card">
    <div className="demo-card-media"><DemoIllustration illustration={illustration} name={row.name}/></div>
    <div><span className="demo-data-badge">Mô phỏng · Không nhận đặt sân</span><h2>{row.name}</h2><p>{row.address}</p>
      {row.district?<span className="demo-verified">Đã đối chiếu khu vực: {row.district}</span>:<span className="demo-unverified">Địa chỉ hành chính chưa xác minh</span>}
      <ul><li>{row.courts} sân con dự kiến</li><li>{row.opening_time}–{row.closing_time}</li><li>{money(row.hourly_price_vnd)}</li></ul>
      <span className="demo-amenities">Chưa có thông tin tiện ích</span>
      <Link to={`/demo-catalog/${row.id}`}>Xem thông tin cơ sở</Link>
    </div></article>;
}

export function MainDemoCatalog({ cutoverData = cutover }) {
  const [params,setParams]=useSearchParams(),q=params.get('q')||'',district=params.get('district')||'';
  const minPrice=params.get('demo_min_price')||'',maxPrice=params.get('demo_max_price')||'';
  const remaining=useMemo(()=>catalogBeforePublicCutover(catalog,cutoverData),[cutoverData]);
  const results=useMemo(()=>filterDemoCatalog(remaining,{q,district,minPrice,maxPrice}),[remaining,q,district,minPrice,maxPrice]);
  const pages=Math.max(1,Math.ceil(results.length/PAGE_SIZE)),page=Math.min(Math.max(1,Number(params.get('demo_page'))||1),pages);
  const visible=results.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
  const update=values=>{const next=new URLSearchParams(params);for(const [key,value] of Object.entries(values)){if(value)next.set(key,String(value));else next.delete(key);}if(!Object.hasOwn(values,'demo_page'))next.set('demo_page','1');setParams(next);};
  if (!remaining.length) return null;
  return <section className="demo-main-section" aria-labelledby="demo-main-heading">
    <div className="demo-main-heading"><div><p>DANH MỤC THAM KHẢO</p><h2 id="demo-main-heading">{remaining.length} cơ sở mô phỏng tại Đà Nẵng</h2></div></div>
    <p>Các cơ sở trong danh mục này chỉ để tham khảo và không nhận đặt sân.</p>
    <div className="demo-price-filters"><label>Giá từ<input aria-label="Giá tham khảo từ" type="number" min="0" step="10000" value={minPrice} onChange={event=>update({demo_min_price:event.target.value})}/></label><label>Giá đến<input aria-label="Giá tham khảo đến" type="number" min="0" step="10000" value={maxPrice} onChange={event=>update({demo_max_price:event.target.value})}/></label><button type="button" onClick={()=>update({demo_min_price:'',demo_max_price:'',demo_page:'1'})}>Xóa bộ lọc giá</button></div>
    <div className="demo-summary"><b>{results.length}/{remaining.length} cơ sở mô phỏng</b><span>•</span><span>{results.reduce((sum,row)=>sum+row.courts,0)} sân con</span></div>
    <div className="demo-grid">{visible.map(row=><DemoCatalogCard key={row.id} row={row}/>)}</div>
    {!visible.length&&<p role="status" className="demo-empty">Không tìm thấy cơ sở phù hợp.</p>}
    <nav className="demo-pages" aria-label="Phân trang danh mục tham khảo trên trang chính"><button disabled={page===1} onClick={()=>update({demo_page:page-1})}>Trang trước</button><span>Trang {page}/{pages}</span><button disabled={page===pages} onClick={()=>update({demo_page:page+1})}>Trang sau</button></nav>
  </section>;
}
export function DemoCatalogList({ cutoverData = cutover }) {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '', district = params.get('district') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const districts = [...new Set(catalog.map(row => row.district).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi'));
  const remaining = useMemo(() => catalogBeforePublicCutover(catalog, cutoverData), [cutoverData]);
  const results = useMemo(() => filterDemoCatalog(remaining, { q, district }), [remaining, q, district]);
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const current = Math.min(page, pages), visible = results.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const update = values => { const next = new URLSearchParams(params); for (const [key,value] of Object.entries(values)) { if(value) next.set(key,String(value)); else next.delete(key); } if (!Object.hasOwn(values,'page')) next.set('page','1'); setParams(next); };
  return <div className="fl-page demo-catalog"><Header/><main>
    <section className="demo-hero"><p>DANH MỤC THAM KHẢO</p><h1>{remaining.length} cơ sở cầu lông mô phỏng tại Đà Nẵng</h1><span>Các cơ sở trong danh mục này chỉ để tham khảo và không nhận đặt sân.</span></section>
    <section className="demo-workspace"><form className="demo-filters" onSubmit={event=>event.preventDefault()}>
      <label>Tìm kiếm<input value={q} onChange={event=>update({q:event.target.value})} placeholder="Tên sân hoặc địa chỉ"/></label>
      <label>Khu vực đã xác minh<select value={district} onChange={event=>update({district:event.target.value})}><option value="">Tất cả khu vực</option>{districts.map(value=><option key={value}>{value}</option>)}</select></label>
      <button type="button" onClick={()=>setParams({page:'1'})}>Xóa bộ lọc</button>
    </form>
    <div className="demo-summary"><b>{results.length} cơ sở</b><span>•</span><span>{remaining.reduce((sum,row)=>sum+row.courts,0)} sân con dự kiến</span></div>
    <div className="demo-grid">{visible.map(row=><DemoCatalogCard key={row.id} row={row}/>)}</div>
    {!visible.length&&<p role="status" className="demo-empty">Không tìm thấy cơ sở phù hợp.</p>}
    <nav className="demo-pages" aria-label="Phân trang danh mục tham khảo"><button disabled={current===1} onClick={()=>update({page:current-1})}>Trang trước</button><span>Trang {current}/{pages}</span><button disabled={current===pages} onClick={()=>update({page:current+1})}>Trang sau</button></nav>
    </section></main><Footer/></div>;
}

export function DemoCatalogDetail({ cutoverData = cutover }) {
  const { demo_id } = useParams(), row = catalog.find(item => item.id === demo_id);
  if (!row) return <div className="fl-page"><Header/><main className="demo-detail"><h1>Không tìm thấy cơ sở</h1><Link to="/demo-catalog">Về danh mục tham khảo</Link></main><Footer/></div>;
  const facilityId = cutoverMappingForDemoId(cutoverData, demo_id);
  if (facilityId) return <Navigate replace to={`/facilities/${facilityId}`}/>;
  const illustration = illustrationForDemoId(demo_id);
  return <div className="fl-page demo-catalog facility-detail-page"><Header/><main className="demo-detail"><nav className="fd-breadcrumb" aria-label="Đường dẫn"><Link to="/">Trang chủ</Link><span aria-hidden="true">›</span><Link to="/facilities">Danh sách sân</Link><span aria-hidden="true">›</span><span aria-current="page">{row.name}</span></nav><p className="demo-kicker">DỮ LIỆU MÔ PHỎNG</p><h1>{row.name}</h1><p>{row.data_notice}</p>
    <figure className="demo-detail-illustration"><div className="demo-detail-media"><DemoIllustration illustration={illustration} name={row.name} eager/></div></figure>
    <dl><div><dt>Địa chỉ tham khảo</dt><dd>{row.address}</dd></div><div><dt>Khu vực</dt><dd>{row.district || 'Chưa xác minh'}</dd></div><div><dt>Số sân dự kiến</dt><dd>{row.courts}</dd></div><div><dt>Giờ hoạt động tham khảo</dt><dd>{row.opening_time}–{row.closing_time}</dd></div><div><dt>Giá tham khảo</dt><dd>{money(row.hourly_price_vnd)}</dd></div></dl>
    <aside><strong>Chỉ xem thông tin</strong><p>Cơ sở này chưa được xác minh để nhận đặt sân.</p><button disabled>Đặt sân</button></aside>
    <p className="demo-attribution">{illustration?'Ảnh minh họa do nhóm dự án tạo.':`Nguồn ảnh tham khảo đã được kiểm tra: ${row.illustration.author}, ${row.illustration.license}.`}</p>
  </main><Footer/></div>;
}
const cutover = demoCutoverForEnvironment(verifiedDemoCutover, import.meta.env);
