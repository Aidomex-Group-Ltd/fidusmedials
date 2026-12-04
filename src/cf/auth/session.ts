// src/cf/auth/session.ts
// Session lifecycle and request authentication: requireAuth / requireRole /
// requireActor for API handlers, plus getMe, logout, and logoutAll.

import {
  DB,
  getEnv,
  jwtSecretHex,
  verifyJwt,
  revokeSession,
  revokeAllSessions,
  bumpTokenVersion,
  audit,
  publicUserFromRow,
  DecodedJwt,
  RequireAuthResult,
  AuthUser,
} from './lib';

/** Identity returned while the credential-free testing bypass is enabled. */
export const AUTH_BYPASS_USER_ID = 'fidus_admin_sync';
export const AUTH_BYPASS_EMAIL = 'consult@fidusmedicals.space';

export function isAuthBypassEnabled(env: any = getEnv() || {}): boolean {
  // Bypass requires the explicit flag OR a non-production runtime. Production
  // omits DISABLE_AUTH entirely (see wrangler.jsonc env.production) so this is
  // false there unless someone deliberately misconfigures the deployment.
  return env.DISABLE_AUTH === 'true' || env.NODE_ENV !== 'production';
}

function bypassUser() {
  return {
    sub: AUTH_BYPASS_USER_ID,
    email: AUTH_BYPASS_EMAIL,
    role: 'System Administrator',
    aud: 'fidus-staging',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 86400,
  } as any;
}

// Many tables carry foreign keys to users(id) for "created_by"/"recorded_by".
// The credential-free bypass identity must therefore exist as a real row in
// environments where the bypass is enabled, otherwise those writes fail with a
// FOREIGN KEY constraint. The insert is `OR IGNORE`, contains no usable
// password, and never runs when the bypass is disabled (i.e. production).
let bypassUserReady = false;
async function ensureBypassUser(): Promise<void> {
  if (bypassUserReady) return;
  const db = DB();
  if (!db) return;
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO users
           (id, name, email, role, department, password_hash, password_salt, status, email_verified_at)
         VALUES (?, 'Credential-free staging admin', ?, 'System Administrator', 'Administration',
                 'disabled', 'disabled', 'active', datetime('now'))`,
      )
      .bind(AUTH_BYPASS_USER_ID, AUTH_BYPASS_EMAIL)
      .run();
    bypassUserReady = true;
  } catch {
    // If seeding fails, handlers that write FK columns will surface a clear DB
    // error; authentication itself must not crash.
  }
}

/**
 * Verify that a request carries a valid session token and that the account is
 * still active. Returns the decoded token with the *current* role/email from the
 * database, so role changes take effect without waiting for token expiry.
 */
export async function requireAuth(
  _ctx: ExecutionContext,
  token: string | null,
  _ip?: string,
): Promise<RequireAuthResult> {
  const env = getEnv() || {};
  if (isAuthBypassEnabled(env)) {
    await ensureBypassUser();
    return { ok: true, user: bypassUser() };
  }

  if (!token) return { ok: false, status: 401, json: { success: false, message: 'Not authenticated' } };

  const decoded = await verifyJwt(token, jwtSecretHex());
  if (!decoded) {
    return { ok: false, status: 401, json: { success: false, message: 'Session expired or invalid' } };
  }

  const db = DB();
  if (!db) return { ok: false, status: 500, json: { success: false, message: 'Database unavailable' } };

  const row = (await db
    .prepare(
      `SELECT id, name, email, phone, role, department, status, email_verified_at,
              token_version, access_revoked_at, deleted_at
       FROM users WHERE id = ?`,
    )
    .bind(decoded.sub)
    .first()) as any;

  if (!row || row.deleted_at) {
    return { ok: false, status: 401, json: { success: false, message: 'User not found or deactivated' } };
  }
  if (row.access_revoked_at) {
    return { ok: false, status: 403, json: { success: false, message: 'Access to this account has been revoked' } };
  }
  if (row.status && row.status !== 'active') {
    return { ok: false, status: 403, json: { success: false, message: 'Account is not active' } };
  }
  if (typeof decoded.tv === 'number' && decoded.tv !== Number(row.token_version || 0)) {
    return { ok: false, status: 401, json: { success: false, message: 'Session revoked. Please sign in again.' } };
  }

  return {
    ok: true,
    user: { ...decoded, role: row.role, email: row.email },
  };
}

/** requireAuth + a role allow-list. */
export async function requireRole(
  ctx: ExecutionContext,
  token: string | null,
  roles: string[],
  ip?: string,
): Promise<RequireAuthResult> {
  const result = await requireAuth(ctx, token, ip);
  if (!result.ok) return result;
  if (!roles.includes(result.user!.role)) {
    return {
      ok: false,
      status: 403,
      json: { success: false, message: `Role '${result.user!.role}' is not authorized for this action` },
    };
  }
  return result;
}

/** Convenience wrapper returning the acting user (or null). */
export async function requireActor(
  ctx: ExecutionContext,
  token?: string | null,
  ip?: string,
): Promise<AuthUser | null> {
  const bearer = token ?? bearerFromContext(ctx);
  const result = await requireAuth(ctx, bearer ?? null, ip);
  if (!result.ok || !result.user) return null;
  return {
    id: result.user.sub,
    email: result.user.email,
    role: result.user.role,
  };
}

function bearerFromContext(ctx: ExecutionContext): string | null {
  const header = ctx.request?.headers?.get('authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  return header.slice(7).trim() || null;
}

// ---------------------------------------------------------------------------
// Profile + sign-out
// ---------------------------------------------------------------------------

export async function getMe(_ctx: ExecutionContext, token: string | null, ip?: string) {
  const result = await requireAuth(_ctx, token, ip);
  if (!result.ok) return { status: result.status, json: result.json };

  // The testing bypass identity has no database row; return it directly rather
  // than failing the session lookup with a 401.
  if (result.user!.sub === AUTH_BYPASS_USER_ID) {
    return {
      status: 200,
      json: {
        success: true,
        data: {
          id: AUTH_BYPASS_USER_ID,
          name: 'System Administrator',
          email: AUTH_BYPASS_EMAIL,
          phone: null,
          role: 'System Administrator',
          department: 'Administration',
          email_verified: true,
          status: 'active',
        },
      },
    };
  }

  const row = (await DB()
    .prepare(
      `SELECT id, name, email, phone, role, department, date_of_birth, sex, blood_group,
              email_verified_at, status, created_at, updated_at, deleted_at
       FROM users WHERE id = ?`,
    )
    .bind(result.user!.sub)
    .first()) as any;

  if (!row || row.deleted_at) {
    return { status: 401, json: { success: false, message: 'User not found or deactivated' } };
  }
  return { status: 200, json: { success: true, data: publicUserFromRow(row) } };
}

export async function logout(
  ctx: ExecutionContext,
  actor?: AuthUser,
  ip?: string,
  token?: string | null,
) {
  if (token) {
    const decoded = await verifyJwt(token, jwtSecretHex());
    if (decoded?.sid) await revokeSession(decoded.sid, decoded.sub);
  }
  if (actor) await audit(ctx, 'user_logout', actor, actor.id, 'user', undefined, ip);
  return { status: 200, json: { success: true, message: 'Signed out' } };
}

export async function logoutAll(ctx: ExecutionContext, token: string | null, ip?: string) {
  const result = await requireAuth(ctx, token, ip);
  if (!result.ok) return { status: result.status, json: result.json };

  await bumpTokenVersion(result.user!.sub);
  await revokeAllSessions(result.user!.sub);
  await audit(ctx, 'user_logout_all', { id: result.user!.sub, email: result.user!.email, role: result.user!.role }, result.user!.sub, 'user', {}, ip);
  return { status: 200, json: { success: true, message: 'All sessions revoked. Please sign in again.' } };
}

export function asAuthUser(decoded: DecodedJwt): AuthUser {
  return { id: decoded.sub, email: decoded.email, role: decoded.role };
}
