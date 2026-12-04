import { buildDatabaseUrl, databaseUrlFor } from './database-url';

describe('buildDatabaseUrl', () => {
  it('builds a postgres url with schema and connection limit', () => {
    expect(
      buildDatabaseUrl({
        host: 'postgres',
        port: 5432,
        user: 'flaghub',
        database: 'flaghub',
        password: 'pw',
        connectionLimit: 20,
      }),
    ).toBe('postgresql://flaghub:pw@postgres:5432/flaghub?schema=public&connection_limit=20');
  });

  it('percent-encodes special characters in credentials and database', () => {
    const url = buildDatabaseUrl({
      host: 'db',
      port: 1,
      user: 'u@x',
      database: 'd b',
      password: 'p@ss:/?#[]%',
    });
    const parsed = new URL(url);
    expect(decodeURIComponent(parsed.password)).toBe('p@ss:/?#[]%');
    expect(decodeURIComponent(parsed.username)).toBe('u@x');
    expect(parsed.hostname).toBe('db');
    expect(parsed.pathname).toBe('/d%20b');
    expect(parsed.searchParams.get('connection_limit')).toBeNull();
  });
});

describe('databaseUrlFor', () => {
  it('combines config and the secret password', () => {
    const url = databaseUrlFor(
      {
        DATABASE_HOST: 'postgres',
        DATABASE_PORT: 5432,
        DATABASE_USER: 'flaghub',
        DATABASE_NAME: 'flaghub',
      },
      { dbPassword: 'p@ss/word' },
      5,
    );
    expect(url).toBe(
      'postgresql://flaghub:p%40ss%2Fword@postgres:5432/flaghub?schema=public&connection_limit=5',
    );
  });
});
