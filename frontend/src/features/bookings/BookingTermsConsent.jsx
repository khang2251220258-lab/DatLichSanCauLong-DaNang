export function BookingTermsConsent({terms,accepted,onChange,disabled=false}) {
  return <section aria-label="Điều khoản đặt sân"><h3>Điều khoản đặt sân</h3>
    {terms ? <><div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{terms.text}</div>
      <label><input type="checkbox" checked={accepted} disabled={disabled} onChange={event=>onChange(event.target.checked)}/> Tôi đã đọc và đồng ý với điều khoản đặt sân</label>
    </> : <p role="alert">Cơ sở chưa công bố điều khoản đặt sân.</p>}
  </section>;
}