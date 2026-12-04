import { api } from './api';

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Previewable in the browser (the API serves these inline). */
export const isPreviewable = (mime: string) => mime.startsWith('image/') || mime === 'text/plain';

/** Fetches an authenticated file and saves it under its original name. */
export async function downloadFile(url: string, name: string): Promise<void> {
  const blob = await api.blob(url);
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 0);
}
