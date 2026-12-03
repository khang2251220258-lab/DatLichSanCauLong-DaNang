import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Header, Footer } from '../facilities/PublicLayout';
import districts from '../../generated/districts.json';
import { addDays, localSearchDate, timeOptions, validateSearchInterval } from '../facilities/guestSearch';
import './home.css';

const icons = {
  search: 'M21 21l-4.4-4.4M19 11a8 8 0 1 0-16 0 8 8 0 0 0 16 0Z',
  pin: 'M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  calendar: 'M8 3v4m8-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  clock: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0ZM12 6v6l4 2',
};

function Icon({name}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>;
}

function CourtLines() {
  return <svg className="home-court-lines" aria-hidden="true" viewBox="0 0 1440 720" preserveAspectRatio="xMidYMid slice" fill="none">
    <rect x="140" y="70" width="1160" height="580" stroke="white" strokeWidth="2"/>
    <path d="M720 70v580" stroke="white" strokeWidth="2" strokeDasharray="10 10"/>
    <path d="M140 135h1160M140 585h1160M530 70v580M910 70v580" stroke="white" strokeWidth="1.5"/>
    <circle cx="1220" cy="180" r="220" stroke="#6ee7b7" strokeWidth="2"/>
    <circle cx="1220" cy="180" r="310" stroke="#6ee7b7"/>
  </svg>;
}

export function Home() {
  const today = localSearchDate(), navigate = useNavigate();
  const [q, setQ] = useState(''), [district, setDistrict] = useState(''), [date, setDate] = useState(today), [startTime, setStartTime] = useState(''), [endTime, setEndTime] = useState(''), [searchError, setSearchError] = useState('');
  function submitSearch(event) {
    event.preventDefault();
    const interval = startTime || endTime ? { date, start_time: startTime, end_time: endTime } : null;
    const error = interval && validateSearchInterval(interval, today);
    if (error) { setSearchError(error); return; }
    const params = new URLSearchParams(interval ?? undefined), normalizedQuery = q.trim().normalize('NFC'), normalizedDistrict = district.trim().normalize('NFC');
    if (normalizedQuery) params.set('q', normalizedQuery);
    if (normalizedDistrict) params.set('district', normalizedDistrict);
    setSearchError('');
    navigate(params.size ? `/facilities?${params}` : '/facilities');
  }
  function clearSearch() {
    setQ(''); setDistrict(''); setDate(today); setStartTime(''); setEndTime(''); setSearchError('');
  }
  return <div className="home-page"><Header/><main className="home-main"><CourtLines/>
    <section className="home-search-section" aria-labelledby="home-search-title"><div className="home-search-shell">
      <div className="home-search-intro"><p>TÌM SÂN TẠI ĐÀ NẴNG</p><h1 id="home-search-title">Tìm sân cầu lông <span>phù hợp với bạn</span></h1><strong>Tìm kiếm theo khu vực, ngày chơi và khung giờ để lựa chọn sân phù hợp tại Đà Nẵng.</strong></div>
      <form className="home-search" onSubmit={submitSearch} noValidate>
        <div className="home-search-fields"><div className="home-search-row home-identity">
          <label className="home-search-name">Tên sân hoặc cơ sở<Icon name="search"/><input aria-label="Tên sân hoặc cơ sở" value={q} onChange={event => setQ(event.target.value)} placeholder="Nhập tên sân hoặc cơ sở" /></label>
          <label>Khu vực<Icon name="pin"/><select aria-label="Khu vực" value={district} onChange={event => setDistrict(event.target.value)}><option value="">Tất cả khu vực</option>{districts.map(value => <option key={value}>{value}</option>)}</select></label>
        </div><div className="home-search-row home-schedule">
          <label>Ngày chơi<Icon name="calendar"/><input aria-label="Ngày chơi" type="date" value={date} min={today} max={addDays(today, 30)} onChange={event => setDate(event.target.value)} /></label>
          <label>Giờ bắt đầu<Icon name="clock"/><select aria-label="Giờ bắt đầu" value={startTime} onChange={event => setStartTime(event.target.value)}><option value="">Chọn giờ</option>{timeOptions.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Giờ kết thúc<Icon name="clock"/><select aria-label="Giờ kết thúc" value={endTime} onChange={event => setEndTime(event.target.value)}><option value="">Chọn giờ</option>{timeOptions.map(value => <option key={value}>{value}</option>)}</select></label>
        </div>
        </div>
        {searchError && <p role="alert" className="home-search-error">{searchError}</p>}
        <div className="home-search-actions"><button type="button" className="home-clear" onClick={clearSearch}>Xóa bộ lọc</button><button type="submit" className="home-submit">Tìm sân <span aria-hidden="true">→</span></button></div>
      </form>
    </div></section>
  </main><Footer/></div>;
}
