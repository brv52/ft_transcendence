export type Theme = 'dark' | 'light';
const KEY = 'flaghub.theme';

/** Dark "terminal" theme by default (§15.2); the choice is remembered per browser. */
export function readTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // storage unavailable (private mode): the theme still applies for this page view
  }
}
