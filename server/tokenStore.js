const crypto = require('crypto');
const { getDB } = require('./db');

/**
 * Persistent & thread-safe OAuth token manager.
 * - Associates access_token -> { refreshToken, expiresAt, userId } in memory + SQLite (`oauth_tokens`).
 * - Syncs fresh/refreshed tokens across ALL of a user's configs in both `configs` and `incoming_request_configs`
 *   (critical because Smartsheet rotates single-use refresh tokens on every refresh).
 * - Deduplicates concurrent refreshes per user using an in-flight Promise lock.
 */
const tokenSessions = new Map();
const refreshLocks = new Map();

function computeExpiresAtIso(expiresInSeconds) {
  const ms = Date.now() + (Number(expiresInSeconds) || 604800) * 1000 - 60000;
  return new Date(ms).toISOString();
}

function storeTokens(accessToken, refreshToken, expiresInSeconds, userId = null, userEmail = null) {
  const expiresAtIso = computeExpiresAtIso(expiresInSeconds);
  const expiresAtMs = new Date(expiresAtIso).getTime();

  tokenSessions.set(accessToken, {
    refreshToken: refreshToken || null,
    expiresAt: expiresAtMs,
    expiresAtIso,
    userId: userId ? String(userId) : null,
  });

  // Clean up old in-memory entries (older than 24h)
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [key, val] of tokenSessions) {
    if (val.expiresAt < cutoff) tokenSessions.delete(key);
  }

  if (userId) {
    try {
      const db = getDB();
      db.run(
        `INSERT INTO oauth_tokens (user_id, user_email, access_token, refresh_token, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           user_email = COALESCE(excluded.user_email, oauth_tokens.user_email),
           access_token = excluded.access_token,
           refresh_token = COALESCE(excluded.refresh_token, oauth_tokens.refresh_token),
           expires_at = excluded.expires_at,
           updated_at = datetime('now')`,
        [String(userId), userEmail || null, accessToken, refreshToken || null, expiresAtIso]
      );
    } catch (err) {
      console.warn('  ⚠️ Could not persist oauth_tokens:', err.message);
    }
  }

  return expiresAtIso;
}

function getRefreshToken(accessToken, userId = null) {
  const mem = tokenSessions.get(accessToken);
  if (mem?.refreshToken) return mem.refreshToken;

  try {
    const db = getDB();
    if (accessToken) {
      const byAccess = db.get(
        'SELECT refresh_token FROM oauth_tokens WHERE access_token = ? AND refresh_token IS NOT NULL',
        [accessToken]
      );
      if (byAccess?.refresh_token) return byAccess.refresh_token;
    }
    if (userId) {
      const byUser = db.get(
        'SELECT refresh_token FROM oauth_tokens WHERE user_id = ? AND refresh_token IS NOT NULL',
        [String(userId)]
      );
      if (byUser?.refresh_token) return byUser.refresh_token;
    }
  } catch {
    // DB might not be ready
  }
  return null;
}

function getLatestUserToken(userId) {
  if (!userId) return null;
  try {
    const db = getDB();
    return db.get('SELECT * FROM oauth_tokens WHERE user_id = ?', [String(userId)]);
  } catch {
    return null;
  }
}

function syncUserTokensToDB({ userId, userEmail = null, accessToken, refreshToken = null, expiresAtIso = null, onlyIfMissingRefresh = false }) {
  if (!userId || !accessToken) return;
  try {
    const db = getDB();
    const uid = String(userId);

    if (onlyIfMissingRefresh) {
      db.run(
        `UPDATE configs
         SET api_token = ?,
             refresh_token = COALESCE(refresh_token, ?),
             token_expires_at = COALESCE(?, token_expires_at),
             user_email = COALESCE(?, user_email)
         WHERE user_id = ?`,
        [accessToken, refreshToken, expiresAtIso, userEmail, uid]
      );
      db.run(
        `UPDATE incoming_request_configs
         SET api_token = ?,
             refresh_token = COALESCE(refresh_token, ?),
             token_expires_at = COALESCE(?, token_expires_at),
             user_email = COALESCE(?, user_email)
         WHERE user_id = ?`,
        [accessToken, refreshToken, expiresAtIso, userEmail, uid]
      );
    } else {
      db.run(
        `UPDATE configs
         SET api_token = ?,
             refresh_token = COALESCE(?, refresh_token),
             token_expires_at = COALESCE(?, token_expires_at),
             user_email = COALESCE(?, user_email)
         WHERE user_id = ?`,
        [accessToken, refreshToken, expiresAtIso, userEmail, uid]
      );
      db.run(
        `UPDATE incoming_request_configs
         SET api_token = ?,
             refresh_token = COALESCE(?, refresh_token),
             token_expires_at = COALESCE(?, token_expires_at),
             user_email = COALESCE(?, user_email)
         WHERE user_id = ?`,
        [accessToken, refreshToken, expiresAtIso, userEmail, uid]
      );
    }
  } catch (err) {
    console.warn('  ⚠️ Failed syncing user tokens to configs:', err.message);
  }
}

function removeToken(accessToken) {
  tokenSessions.delete(accessToken);
}

/**
 * Low-level Smartsheet refresh_token grant.
 * Returns { accessToken, refreshToken, expiresIn, expiresAtIso } or null on failure.
 */
async function refreshAccessToken(refreshToken) {
  const clientId = process.env.SMARTSHEET_CLIENT_ID;
  const clientSecret = process.env.SMARTSHEET_CLIENT_SECRET;

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const hash = crypto
    .createHash('sha256')
    .update(`${clientSecret}|${refreshToken}`)
    .digest('hex');

  try {
    const res = await fetch('https://api.smartsheet.com/2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
        hash: hash,
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.access_token) {
      console.error('  ❌ Token refresh failed:', data.message || data.error || JSON.stringify(data));
      return null;
    }

    const expiresAtIso = computeExpiresAtIso(data.expires_in);
    console.log('  🔑 Token refreshed successfully');
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresIn: data.expires_in,
      expiresAtIso,
    };
  } catch (err) {
    console.error('  ❌ Token refresh error:', err.message);
    return null;
  }
}

/**
 * Thread-safe token refresh for a background config.
 * Deduplicates concurrent refreshes for the same user/refresh_token and updates ALL configs for that user.
 */
async function refreshConfigToken(config) {
  const userId = config.user_id ? String(config.user_id) : null;
  const storedUserToken = userId ? getLatestUserToken(userId) : null;
  const activeRefreshToken = config.refresh_token || storedUserToken?.refresh_token || null;

  // If oauth_tokens already has a DIFFERENT, newer access_token than this config, reuse it without calling Smartsheet
  if (storedUserToken?.access_token && storedUserToken.access_token !== config.api_token) {
    const expiresMs = storedUserToken.expires_at ? Date.parse(storedUserToken.expires_at) : Infinity;
    if (isNaN(expiresMs) || expiresMs > Date.now() + 60_000) {
      syncUserTokensToDB({
        userId,
        accessToken: storedUserToken.access_token,
        refreshToken: storedUserToken.refresh_token,
        expiresAtIso: storedUserToken.expires_at,
      });
      return {
        accessToken: storedUserToken.access_token,
        refreshToken: storedUserToken.refresh_token,
        expiresAtIso: storedUserToken.expires_at,
      };
    }
  }

  if (!activeRefreshToken) {
    return null;
  }

  const lockKey = userId || `rt:${activeRefreshToken}`;
  if (refreshLocks.has(lockKey)) {
    return refreshLocks.get(lockKey);
  }

  const promise = (async () => {
    try {
      const fresh = await refreshAccessToken(activeRefreshToken);
      if (!fresh) return null;

      storeTokens(fresh.accessToken, fresh.refreshToken, fresh.expiresIn, userId, config.user_email);

      if (userId) {
        syncUserTokensToDB({
          userId,
          userEmail: config.user_email,
          accessToken: fresh.accessToken,
          refreshToken: fresh.refreshToken,
          expiresAtIso: fresh.expiresAtIso,
        });
      } else {
        // Legacy row with no user_id: update any configs that shared the same old api_token
        const db = getDB();
        db.run(
          'UPDATE configs SET api_token = ?, refresh_token = ?, token_expires_at = ? WHERE api_token = ?',
          [fresh.accessToken, fresh.refreshToken, fresh.expiresAtIso, config.api_token]
        );
        db.run(
          'UPDATE incoming_request_configs SET api_token = ?, refresh_token = ?, token_expires_at = ? WHERE api_token = ?',
          [fresh.accessToken, fresh.refreshToken, fresh.expiresAtIso, config.api_token]
        );
      }

      return fresh;
    } finally {
      refreshLocks.delete(lockKey);
    }
  })();

  refreshLocks.set(lockKey, promise);
  return promise;
}

module.exports = {
  storeTokens,
  getRefreshToken,
  getLatestUserToken,
  syncUserTokensToDB,
  removeToken,
  refreshAccessToken,
  refreshConfigToken,
};
