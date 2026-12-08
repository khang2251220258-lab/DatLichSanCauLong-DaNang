import { useState } from 'react';
import { money } from '../facilities/detailRules';
import { useReliableAdminRead } from '../admin/useReliableAdminRead';

import { analyticsInsightsResponse } from './analyticsInsightsResponse';

import './analytics-insights.css';

const labels = {
  status: 'Trạng thái đặt sân', date: 'Xu hướng đặt sân theo ngày', hour: 'Giờ bắt đầu phổ biến',
  weekday: 'Nhu cầu theo thứ', facility: 'So sánh cơ sở', court: 'So sánh sân', area: 'Nhu cầu theo khu vực',
  account: 'Vai trò và trạng thái tài khoản', facility_status: 'Trạng thái cơ sở', court_status: 'Trạng thái sân',
  registration: 'Đăng ký mới theo ngày', registration_previous: 'Đăng ký mới kỳ trước',
};
const names = {
  CONFIRMED:'Đã xác nhận', COMPLETED:'Đã hoàn thành', CANCELLED:'Đã hủy', REJECTED:'Đã từ chối',
  PENDING_CONFIRMATION:'Đang chờ xác nhận', PENDING_PAYMENT:'Đang chờ thanh toán', PAYMENT_ISSUE:'Cần kiểm tra thanh toán',
  EXPIRED:'Đã hết hạn', CUSTOMER:'Khách hàng', OWNER:'Chủ sân', ADMIN:'Quản trị viên', ACTIVE:'Đang hoạt động',
  INACTIVE:'Ngừng hoạt động', LOCKED:'Đã khóa', DRAFT:'Bản nháp', PENDING:'Đang chờ duyệt', SUSPENDED:'Tạm ngừng',
  'Previous period':'Kỳ trước',
};
const palette=['#047857','#2563a3','#b45309','#be185d','#6d28d9','#0e7490','#475569'];
const ownerStatusColors={CONFIRMED:'#16A34A',PENDING_CONFIRMATION:'#EAB308',PENDING_PAYMENT:'#EAB308',
  COMPLETED:'#2563EB',CANCELLED:'#94A3B8',REJECTED:'#DC2626'};
const number=new Intl.NumberFormat('vi-VN');
const dateLabel=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)?value.split('-').reverse().join('/'):value;
const weekday=['Thứ Hai','Thứ Ba','Thứ Tư','Thứ Năm','Thứ Sáu','Thứ Bảy','Chủ nhật'];

function labelFor(kind, value) {
  if (kind==='weekday') return weekday[Number(value)-1] ?? value;
  if (kind==='date' || kind==='registration') return dateLabel(value);
  if (kind==='facility' || kind==='court') return value.replace(/^\d+ · /,'');
  return value.split(' · ').map(part=>names[part] ?? 'Trạng thái khác').join(' · ');
}

function Chart({kind,title=labels[kind],rows,type='bars',statusColors}) {
  const className='oa-section ai-chart ai-'+type+(kind ? ' ai-group-'+kind : '');
  if (!rows.length) return <section className={className}><h3>{title}</h3><p>Chưa có dữ liệu.</p></section>;
  const ordered=type==='bars'?[...rows].sort((a,b)=>b.count-a.count):[...rows].sort((a,b)=>a.label.localeCompare(b.label, 'vi', {numeric:true}));
  const maximum=Math.max(1,...ordered.map(row=>row.count));
  const total=ordered.reduce((sum,row)=>sum+row.count,0);
  const display=ordered.map(row=>row.display ?? (kind==='area'||kind==='hour'?row.label:labelFor(kind,row.label)));
  const colors=ordered.map(({label},index)=>statusColors?.[label] ?? palette[index%palette.length]);
  let offset=0;
  const segments=ordered.map((row,index)=>{
    const start=offset;
    offset+=total?row.count/total*100:0;
    return colors[index]+' '+start+'% '+offset+'%';
  });
  const step=Math.ceil(maximum/4);
  const ticks=[4,3,2,1,0].map(tick=>tick*step);
  const points=ordered.map((row,index)=>[ordered.length===1?50:100*index/(ordered.length-1),100-100*row.count/ticks[0]]);
  return <section className={className}>
    <h3>{title}</h3>
    {type==='line' && <div className="ai-line-frame" aria-hidden="true">
      <div className="ai-axis-y">{ticks.map(tick=><span key={tick}>{number.format(tick)}</span>)}</div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="ai-line-plot">
        {ticks.map((tick,index)=><line key={tick} x1="0" x2="100" y1={index*25} y2={index*25} className="ai-grid-line" vectorEffect="non-scaling-stroke"/>)}
        <polygon points={`${points[0][0]},100 ${points.map(point=>point.join(',')).join(' ')} ${points.at(-1)[0]},100`} fill="#d1fae5" opacity=".75"/>
        <polyline points={points.map(point=>point.join(',')).join(' ')} fill="none" stroke="#047857" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
        {points.map(([x,y],index)=><line key={index} x1={x} x2={x} y1={y} y2={y} stroke="#047857" strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}
      </svg>
      <div className="ai-axis"><span>{display[0]}</span>{display.length>2&&<span>{display[Math.floor((display.length-1)/2)]}</span>}{display.length>1&&<span>{display.at(-1)}</span>}</div>
    </div>}
    {type==='donut' && <div className="ai-ring" aria-hidden="true" style={{background:total?'conic-gradient('+segments.join(',')+')':'#e2e8f0'}}><span>{number.format(total)}</span></div>}
    {type==='columns' && <div className="ai-columns-plot" aria-hidden="true">{ordered.map((row,index)=><div key={row.label} title={display[index]+': '+row.count}><i style={{height:row.count/maximum*100+'%'}}/></div>)}</div>}
    {type==='line'||type==='columns'?<details><summary>Xem số liệu theo từng mục</summary><ul className="ai-chart-list">{ordered.map((row,index)=><li key={row.label}><span>{display[index]}</span><strong>{number.format(row.count)}</strong></li>)}</ul></details>:
      <ul className="ai-chart-list">{ordered.map((row,index)=><li key={row.label}>
        <span>{type==='donut'&&<i className="ai-swatch" aria-hidden="true" style={{background:colors[index]}}/>}{display[index]}
        {(kind==='court'||kind==='facility')&&display.indexOf(display[index])!==display.lastIndexOf(display[index])&&<small> · Mã {row.label.split(' · ')[0]}</small>}</span>
        <strong>{number.format(row.count)}</strong>
        {type==='bars'&&<div className="ai-track" aria-hidden="true"><i style={{width:row.count/maximum*100+'%'}}/></div>}
      </li>)}</ul>}
  </section>;
}

export function AnalyticsInsights({path,admin=false}) {
  const read=useReliableAdminRead(path,analyticsInsightsResponse);
  if (read.loading) return <p role="status">Đang tải thống kê đặt sân…</p>;
  if (read.error) return <div role="alert">Chưa thể tải phân tích. <button type="button" onClick={()=>void read.refresh().catch(()=>{})}>Thử lại</button></div>;
  const data=read.value?.data;
  if (!data) return null;
  const {current,previous,groups}=data;
  const demoMode=read.value?.meta?.graduation_demo_analytics;
  const pick=key=>groups.filter(row=>row.kind===key);
  const stats=[
    ['Số buổi đặt sân',current.occurrences],['Buổi một lần',current.one_time],['Buổi định kỳ',current.recurring],
    ['Tổng giá trị đặt sân',money(current.booking_value)],['Giá trị lượt đã hoàn thành',money(current.completed_value)],
    ['Tỷ lệ hủy',current.cancellation_rate===null ? '—' : current.cancellation_rate+'%'],
    ['Khách hàng duy nhất',current.customers],['Khách quay lại',data.returning_customers],
    ...(admin ? [['Tài khoản',pick('account').reduce((sum,row)=>sum+row.count,0)],
      ['Cơ sở trong phạm vi',pick('facility_status').reduce((sum,row)=>sum+row.count,0)],
      ['Sân trong phạm vi',pick('court_status').reduce((sum,row)=>sum+row.count,0)],
      ['Đăng ký mới',pick('registration').reduce((sum,row)=>sum+row.count,0)]] : []),
  ];
  return <section className={`ai-dashboard ai-${admin?'admin':'owner'}`} aria-label="Phân tích đặt sân"><h2>Phân tích đặt sân</h2>
    {admin ? <div className="ai-disclosure">
      {demoMode===true && <p>Thống kê có bao gồm dữ liệu mô phỏng.</p>}
      {demoMode===false && <p>Thống kê hoạt động loại trừ các cơ sở mô phỏng và cơ sở chỉ xem trước.</p>}
      <p>Dữ liệu lịch sử chưa phân loại có thể xuất hiện. Giá trị đặt sân không phản ánh doanh thu đã nhận.</p>
      <p>Thống kê tài khoản và đăng ký có thể bao gồm tài khoản mô phỏng.</p>
    </div> : <>
      {demoMode===true && <small className="oa-disclosure-note">Bao gồm dữ liệu mô phỏng</small>}
      {demoMode===false && <small className="oa-disclosure-note">Thống kê hoạt động loại trừ các cơ sở mô phỏng và cơ sở chỉ xem trước.</small>}
    </>}
    <dl className="ai-kpis">{stats.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{typeof value==='number'?number.format(value):value}</dd></div>)}</dl>
    <p className="ai-period">Kỳ trước ({dateLabel(data.previous_from)} – {dateLabel(data.previous_to)}): {previous.occurrences} buổi · {money(previous.booking_value)} giá trị đặt sân
      {previous.cancellation_rate===null?'': ' · '+previous.cancellation_rate+'% hủy'}</p>
    {current.occurrences===0 && <p>Chưa có lượt đặt sân trong khoảng đã chọn.</p>}
    <div className="ai-grid">
      <Chart kind="date" rows={pick('date')} type="line"/>
      <Chart kind="status" rows={pick('status')} type="donut" statusColors={admin?undefined:ownerStatusColors}/>
      {(admin ? ['facility_status','court_status','facility','area'] : ['weekday','hour']).map(kind=><Chart key={kind} kind={kind} rows={pick(kind)}
        type={admin?'bars':'columns'}/>)}
      <Chart kind="mix" title="Một lần và định kỳ" rows={[
        {label:'one-time',display:'Một lần',count:current.one_time},
        {label:'recurring',display:'Định kỳ',count:current.recurring},
      ]}/>
      {(admin ? ['registration','registration_previous','account'] : ['facility','court']).map(kind=><Chart key={kind} kind={kind} rows={pick(kind)}
        type={kind==='registration'?'line':'bars'}/>)}
    </div>
  </section>;
}

export function AnalyticsRangeForm({range,onApply}) {
  const [invalid,setInvalid]=useState(false);
  return <form className="oa-filters" onSubmit={event=>{
    event.preventDefault();
    const values=new FormData(event.currentTarget), from=values.get('from'), to=values.get('to');
    const days=(Date.parse(to)-Date.parse(from))/86400000;
    if (!(days>=0 && days<366)) {setInvalid(true);return;}
    setInvalid(false);
    onApply({from,to});
  }}>
    <label>Từ ngày<input type="date" name="from" required defaultValue={range.from}/></label>
    <label>Đến ngày<input type="date" name="to" required defaultValue={range.to}/></label>
    <button type="submit">Áp dụng</button>
    {invalid&&<p role="alert">Khoảng ngày phải từ 1 đến 366 ngày.</p>}
  </form>;
}
