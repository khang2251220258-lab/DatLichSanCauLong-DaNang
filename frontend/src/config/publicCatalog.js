export const API_ONLY_CATALOG = 'api-only';
export const HYBRID_DEMO_CATALOG = 'hybrid-demo';

export function resolvePublicCatalogMode(env = {}) {
  const value = env.VITE_PUBLIC_CATALOG_MODE;
  if (value === API_ONLY_CATALOG || value === HYBRID_DEMO_CATALOG) return value;
  if (env.PROD) throw new Error('PUBLIC_CATALOG_MODE_REQUIRED');
  if (value === undefined || value === null || value === '') return HYBRID_DEMO_CATALOG;
  throw new Error('PUBLIC_CATALOG_MODE_INVALID');
}

export const publicCatalogMode = resolvePublicCatalogMode(import.meta.env);
export const hybridDemoCatalogEnabled = publicCatalogMode === HYBRID_DEMO_CATALOG;
