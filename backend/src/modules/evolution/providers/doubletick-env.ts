/** Local dev only — never disables DoubleTick when NODE_ENV=production. */
export function isDoubletickApiDisabled(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.DISABLE_DOUBLETICK_API === 'true'
  );
}
