/**
 * Conventional Commits + a mandatory `Contributor:` trailer.
 *
 * The trailer value is a role placeholder (ROLE_TL, ROLE_PM, ROLE_PO, ROLE_FE, ROLE_SEC)
 * that is later mapped to real 42 logins — see CONTRIBUTING.md and scripts/contributors.sh.
 */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'type-enum': [
      2,
      'always',
      [
        'build',
        'chore',
        'ci',
        'docs',
        'feat',
        'fix',
        'perf',
        'refactor',
        'revert',
        'style',
        'test',
      ],
    ],
    'scope-case': [2, 'always', 'kebab-case'],
    'header-max-length': [2, 'always', 100],
    'body-max-line-length': [1, 'always', 100],
    'trailer-exists': [2, 'always', 'Contributor:'],
  },
};
