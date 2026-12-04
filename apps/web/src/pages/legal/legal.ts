/** Who runs this instance; set at build time so every deployment names its own controller. */
export const LEGAL = {
  operator: import.meta.env.VITE_OPERATOR_NAME || 'the FlagHub project team (42 ft_transcendence)',
  contact: import.meta.env.VITE_CONTACT_EMAIL || 'contact@flaghub.local',
  updated: '2026-12-04',
} as const;
