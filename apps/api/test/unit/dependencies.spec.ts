import { readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';

/**
 * The production image installs only declared dependencies (`pnpm deploy --prod`), so a package
 * that is merely hoisted from another one works in dev and crashes the container at boot.
 */
describe('runtime dependencies', () => {
  const root = join(__dirname, '..', '..');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const builtins = new Set(builtinModules);

  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return sources(p);
      return /\.ts$/.test(n) && !/\.spec\.ts$/.test(n) ? [p] : [];
    });
  }

  function packageOf(spec: string): string | null {
    if (spec.startsWith('.') || spec.startsWith('node:') || builtins.has(spec.split('/')[0]!))
      return null;
    const parts = spec.split('/');
    return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  }

  it('every package imported by src/ (except type-only) is a production dependency', () => {
    const missing = new Set<string>();
    for (const file of sources(join(root, 'src'))) {
      const code = readFileSync(file, 'utf8');
      for (const m of code.matchAll(/^import\s+(type\s+)?[^'"]*?from\s+'([^']+)'/gm)) {
        if (m[1]) continue;
        const name = packageOf(m[2]!);
        if (name && !(name in pkg.dependencies))
          missing.add(`${name} (${file.slice(root.length + 1)})`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
