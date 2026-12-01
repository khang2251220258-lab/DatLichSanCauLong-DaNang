const normalized = value => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('vi');

export function filterDemoCatalog(rows, { q = '', district = '', minPrice = '', maxPrice = '' }) {
  const term = normalized(q);
  const minimum = minPrice === '' ? null : Number(minPrice), maximum = maxPrice === '' ? null : Number(maxPrice);
  return rows.filter(row => (!term || normalized(`${row.name} ${row.address}`).includes(term))
    && (!district || row.district === district)
    && (minimum === null || Number(row.hourly_price_vnd) >= minimum)
    && (maximum === null || Number(row.hourly_price_vnd) <= maximum));
}
