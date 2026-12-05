/**
 * Pins the server-local hour seen by the solve achievements to noon, so an e2e run between
 * 02:00 and 05:00 (CI runs in UTC) does not also award NIGHT_OWL and shift the asserted
 * achievement sets and XP totals. `Date#getHours` is only read by the achievement criteria;
 * NIGHT_OWL's window itself is covered by the criteria unit tests. Re-applied before every
 * test so a suite restoring its mocks cannot undo it.
 */
beforeEach(() => {
  jest.spyOn(Date.prototype, 'getHours').mockReturnValue(12);
});
