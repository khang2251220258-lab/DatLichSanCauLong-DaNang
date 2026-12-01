export const uatDatabase = 'phase12_website_uat';
export const uatRole = 'phase12_local';
export const uatPort = 55433;
export const uatApproval = 'I_APPROVE_PHASE12_LOCAL_PROVISION_SEED_START';
export const uatIdentitySql = "SELECT current_database() AS db, current_user AS role, session_user AS session_role, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('data_directory') AS directory, current_setting('server_version_num') AS version, current_setting('listen_addresses') AS listeners";

export function localUatConfig(env) {
  if (env.BOOKING_PHASE12_UAT !== '1' || env.PHASE12_APPROVAL !== uatApproval
    || env.NODE_ENV !== 'development' || env.DATABASE_URL !== undefined || env.DIRECT_URL !== undefined
    || !/^[a-f0-9]{64}$/u.test(env.PHASE12_PG_PASSWORD ?? '')
    || Object.keys(env).some(key => /^(CLOUDINARY|RESEND|GOOGLE_OAUTH)_/i.test(key))) {
    throw new Error('PHASE12_CONFIGURATION_BLOCKED');
  }
  return { host: '127.0.0.1', port: uatPort, user: uatRole, database: uatDatabase,
    password: env.PHASE12_PG_PASSWORD, ssl: false, connectionTimeoutMillis: 5000, options: '-c timezone=UTC' };
}

export function assertUatIdentity(row, directory, database = uatDatabase) {
  const key = value => String(value).replaceAll('\\', '/').toLowerCase();
  if (!/^e:\/booking_rehearsal\/phase12-uat-[a-f0-9-]{36}\/data$/u.test(key(directory))
    || !row || ![uatDatabase, 'postgres'].includes(database) || row.db !== database || row.role !== uatRole
    || row.session_role !== uatRole || row.host !== '127.0.0.1' || row.port !== uatPort
    || row.version !== '170011' || row.listeners !== '127.0.0.1' || key(row.directory) !== key(directory)) {
    throw new Error('PHASE12_IDENTITY_BLOCKED');
  }
}
