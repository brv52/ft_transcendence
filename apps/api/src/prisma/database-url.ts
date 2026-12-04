export interface DbParams {
  host: string;
  port: number;
  user: string;
  database: string;
  password: string;
  connectionLimit?: number;
}

/** Builds a PostgreSQL URL with every component percent-encoded. */
export function buildDatabaseUrl(p: DbParams): string {
  const u = new URL('postgresql://localhost');
  u.hostname = p.host;
  u.port = String(p.port);
  u.username = encodeURIComponent(p.user);
  u.password = encodeURIComponent(p.password);
  u.pathname = `/${encodeURIComponent(p.database)}`;
  u.searchParams.set('schema', 'public');
  if (p.connectionLimit) u.searchParams.set('connection_limit', String(p.connectionLimit));
  return u.toString();
}

/** The application's database URL from config + the Vault-provided password. */
export function databaseUrlFor(
  config: {
    DATABASE_HOST: string;
    DATABASE_PORT: number;
    DATABASE_USER: string;
    DATABASE_NAME: string;
  },
  secrets: { dbPassword: string },
  connectionLimit?: number,
): string {
  return buildDatabaseUrl({
    host: config.DATABASE_HOST,
    port: config.DATABASE_PORT,
    user: config.DATABASE_USER,
    database: config.DATABASE_NAME,
    password: secrets.dbPassword,
    connectionLimit,
  });
}
