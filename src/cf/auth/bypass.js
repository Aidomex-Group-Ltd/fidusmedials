export const AUTH_BYPASS_USER_ID = 'fidus_admin_sync';
export const AUTH_BYPASS_EMAIL = 'consult@fidusmedicals.space';

export function isAuthBypassEnabled(env = {}) {
  // Hard refusal: never allow credential-free bypass in production, even if a
  // flag is accidentally set. Non-production runtimes may enable bypass only
  // with the explicit DISABLE_AUTH=true flag.
  if (env?.NODE_ENV === 'production') return false;
  return env?.DISABLE_AUTH === 'true';
}
