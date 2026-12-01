export function resolvePublicCatalogOnly(value, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error('PUBLIC_CATALOG_ONLY_REQUIRED');
    return false;
  }
  if (value === '0') return false;
  if (value === '1') return true;
  throw new Error('PUBLIC_CATALOG_ONLY_INVALID');
}

export function resolveFrontendOrigin(value, {production = false} = {}) {
  if (!value) {
    if (production) throw new Error('FRONTEND_URL_REQUIRED');
    return 'http://localhost:5173';
  }
  let url;
  try { url = new URL(value); } catch { throw new Error('FRONTEND_URL_INVALID'); }
  if ((!['http:', 'https:'].includes(url.protocol)) || (production && url.protocol !== 'https:') ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('FRONTEND_URL_INVALID');
  return url.origin;
}
