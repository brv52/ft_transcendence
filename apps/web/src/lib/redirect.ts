/** Only same-site paths are accepted as a post-login redirect (no open redirect). */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return '/challenges';
  return next;
}
