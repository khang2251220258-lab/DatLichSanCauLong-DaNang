export function resolvePublicCatalogOnly(env = {}) {
  const value = env.VITE_PUBLIC_CATALOG_ONLY;
  if (value === undefined || value === null || value === '') {
    if (env.PROD) throw new Error('PUBLIC_CATALOG_ONLY_REQUIRED');
    return false;
  }
  if (value === '0') return false;
  if (value === '1') return true;
  throw new Error('PUBLIC_CATALOG_ONLY_INVALID');
}

export const publicCatalogOnly = resolvePublicCatalogOnly(import.meta.env);
