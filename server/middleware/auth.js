const userCache = new Map();

async function authMiddleware(req, res, next) {
  const token = req.headers['x-smartsheet-token'];
  if (!token) {
    return res.status(401).json({
      error: 'Authentication required. Please sign in with your Smartsheet account.',
    });
  }
  req.smartsheetToken = token;

  // Resolve user info from cache or Smartsheet API
  let user = userCache.get(token);
  if (!user) {
    try {
      const resp = await fetch('https://api.smartsheet.com/2.0/users/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.status === 401) {
        return res.status(401).json({
          error: 'Smartsheet session expired. Please sign in with Smartsheet again.',
        });
      }
      if (resp.ok) {
        const u = await resp.json();
        user = {
          id: String(u.id),
          email: u.email,
          name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
        };
        userCache.set(token, user);
        // Expire cache entry after 15 minutes
        setTimeout(() => userCache.delete(token), 15 * 60 * 1000);
      }
    } catch (e) {
      // ignore transient network errors
    }
  }

  req.user = user || null;
  req.smartsheetUserId = user?.id || null;
  next();
}

module.exports = authMiddleware;

