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
