const crypto = require('crypto');

/**
 * Server-side token store for OAuth sessions.
 * Maps access_token -> { refreshToken, expiresAt }
 * Used to associate a user's access_token with their refresh_token
 * so we can store it when they create a config.
 */
const tokenSessions = new Map();

function storeTokens(accessToken, refreshToken, expiresInSeconds) {
  const expiresAt = Date.now() + (expiresInSeconds || 604800) * 1000 - 60000; // 1 min buffer
  tokenSessions.set(accessToken, { refreshToken, expiresAt });
  // Clean up old sessions (older than 24h) to prevent memory leak
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [key, val] of tokenSessions) {
    if (val.expiresAt < cutoff) tokenSessions.delete(key);
  }
}

function getRefreshToken(accessToken) {
  return tokenSessions.get(accessToken)?.refreshToken || null;
}

function removeToken(accessToken) {
  tokenSessions.delete(accessToken);
}

/**
 * Refresh an expired Smartsheet OAuth token.
 * Returns { accessToken, refreshToken, expiresIn } or null on failure.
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
      console.error('  ❌ Token refresh failed:', data.message || data.error || 'Unknown error');
      return null;
    }

    console.log('  🔑 Token refreshed successfully');
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
    };
  } catch (err) {
    console.error('  ❌ Token refresh error:', err.message);
    return null;
  }
}

module.exports = { storeTokens, getRefreshToken, removeToken, refreshAccessToken };
