const express = require('express');
const crypto = require('crypto');
const router = express.Router();

// Get server authentication configuration
router.get('/config', (req, res) => {
  const hasOAuth = Boolean(process.env.SMARTSHEET_CLIENT_ID && process.env.SMARTSHEET_CLIENT_SECRET);
  const hasEnvToken = Boolean(process.env.SMARTSHEET_API_TOKEN);
  res.json({
    oauthEnabled: hasOAuth,
    envTokenAvailable: hasEnvToken,
  });
});

// Generate Smartsheet OAuth authorization URL
router.get('/oauth/url', (req, res) => {
  const clientId = process.env.SMARTSHEET_CLIENT_ID;
  if (!clientId) {
    return res.status(400).json({
      error: 'OAuth is not configured on this server. Set SMARTSHEET_CLIENT_ID and SMARTSHEET_CLIENT_SECRET in .env',
    });
  }

  const hostUrl =
    process.env.RENDER_EXTERNAL_URL ||
    process.env.PUBLIC_URL ||
    `${req.protocol}://${req.get('host')}`;
  const redirectUri =
    process.env.SMARTSHEET_REDIRECT_URI || `${hostUrl}/api/auth/oauth/callback`;
  const state = crypto.randomBytes(16).toString('hex');
  const scope = encodeURIComponent('READ_SHEETS WRITE_SHEETS ADMIN_WEBHOOKS');

  const oauthUrl = `https://app.smartsheet.com/b/authorize?response_type=code&client_id=${encodeURIComponent(
    clientId
  )}&scope=${scope}&state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`;

  res.json({ url: oauthUrl, redirectUri });
});

// OAuth Callback endpoint from Smartsheet
router.get('/oauth/callback', async (req, res) => {
  const { code, error, error_description } = req.query;

  if (error) {
    return res.redirect(`/?error=${encodeURIComponent(error_description || error)}`);
  }

  if (!code) {
    return res.redirect('/?error=Authorization+code+missing');
  }

  const clientId = process.env.SMARTSHEET_CLIENT_ID;
  const clientSecret = process.env.SMARTSHEET_CLIENT_SECRET;
  const hostUrl =
    process.env.RENDER_EXTERNAL_URL ||
    process.env.PUBLIC_URL ||
    `${req.protocol}://${req.get('host')}`;
  const redirectUri =
    process.env.SMARTSHEET_REDIRECT_URI || `${hostUrl}/api/auth/oauth/callback`;

  try {
    // Generate SHA-256 hash of (clientSecret | code) as required by Smartsheet OAuth
    const hash = crypto
      .createHash('sha256')
      .update(`${clientSecret}|${code}`)
      .digest('hex');

    const tokenRes = await fetch('https://api.smartsheet.com/2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: code,
        hash: hash,
        redirect_uri: redirectUri,
      }),
    });

    const tokenData = await tokenRes.json();

    if (!tokenRes.ok || !tokenData.access_token) {
      console.error('OAuth token exchange error:', tokenData);
      return res.redirect(
        `/?error=${encodeURIComponent(
          tokenData.message || tokenData.error || 'Token exchange failed'
        )}`
      );
    }

    // Redirect user to the frontend with the access token
    res.redirect(`/?token=${encodeURIComponent(tokenData.access_token)}`);
  } catch (err) {
    console.error('OAuth callback error:', err.message);
    res.redirect(`/?error=${encodeURIComponent(err.message)}`);
  }
});

// Login using system token from .env (if configured)
router.post('/env-token', async (req, res) => {
  const envToken = process.env.SMARTSHEET_API_TOKEN;
  if (!envToken) {
    return res
      .status(404)
      .json({ error: 'No system token configured in environment variables' });
  }

  try {
    const response = await fetch('https://api.smartsheet.com/2.0/users/me', {
      headers: { Authorization: `Bearer ${envToken}` },
    });

    if (!response.ok) {
      return res
        .status(401)
        .json({ error: 'System token is invalid or expired in server configuration' });
    }

    const user = await response.json();
    res.json({
      token: envToken,
      user: {
        email: user.email,
        name: `${user.firstName} ${user.lastName}`.trim(),
      },
    });
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Failed to authenticate system token', details: err.message });
  }
});

// Validate any Smartsheet API token
router.post('/validate', async (req, res) => {
  const { token } = req.body;
  if (!token) {
    return res.status(400).json({ error: 'Token is required' });
  }

  try {
    const response = await fetch('https://api.smartsheet.com/2.0/users/me', {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      return res
        .status(401)
        .json({ error: 'Invalid API token', details: err });
    }

    const user = await response.json();
    res.json({
      valid: true,
      user: {
        email: user.email,
        name: `${user.firstName} ${user.lastName}`.trim(),
      },
    });
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Failed to validate token', details: err.message });
  }
});

module.exports = router;
