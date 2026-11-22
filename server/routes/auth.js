const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { storeTokens } = require('../tokenStore');

// Get server authentication configuration
router.get('/config', (req, res) => {
  const hasOAuth = Boolean(
    process.env.SMARTSHEET_CLIENT_ID && process.env.SMARTSHEET_CLIENT_SECRET
  );
  const requireAccessCode = Boolean(process.env.APP_ACCESS_CODE);
  res.json({
    oauthEnabled: hasOAuth,
    requireAccessCode: requireAccessCode,
  });
});

// Generate Smartsheet OAuth authorization URL (JSON)
router.get('/oauth/url', (req, res) => {
  const clientId = process.env.SMARTSHEET_CLIENT_ID;
  if (!clientId) {
    return res.status(400).json({
      error: 'Smartsheet OAuth is not configured on this server. Set SMARTSHEET_CLIENT_ID and SMARTSHEET_CLIENT_SECRET in environment.',
    });
  }

  // Validate optional app access code if configured
  if (process.env.APP_ACCESS_CODE) {
    const providedCode = req.query.accessCode;
    if (providedCode !== process.env.APP_ACCESS_CODE) {
      return res.status(403).json({ error: 'Invalid application access code' });
    }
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

  res.json({ url: oauthUrl });
});

// Direct Smartsheet OAuth redirect route (matches /api/auth/smartsheet or /api/auth/login)
router.get(['/smartsheet', '/login'], (req, res) => {
  const clientId = process.env.SMARTSHEET_CLIENT_ID;
  if (!clientId) {
    return res.redirect('/?error=' + encodeURIComponent('Smartsheet OAuth is not configured. Set SMARTSHEET_CLIENT_ID and SMARTSHEET_CLIENT_SECRET on Render.'));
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

  res.redirect(oauthUrl);
});

// Handle OAuth Callback from Smartsheet (support both /oauth/callback and /smartsheet/callback)
const handleOAuthCallback = async (req, res) => {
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
        client_secret: clientSecret,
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

    // Store refresh_token server-side
    if (tokenData.refresh_token) {
      storeTokens(tokenData.access_token, tokenData.refresh_token, tokenData.expires_in);
      console.log('  🔑 OAuth tokens stored (access + refresh)');
    }

    // Fetch user details from Smartsheet
    let userName = '';
    let userEmail = '';
    let userId = '';
    try {
      const userRes = await fetch('https://api.smartsheet.com/2.0/users/me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (userRes.ok) {
        const u = await userRes.json();
        userId = String(u.id || '');
        userEmail = u.email || '';
        userName = `${u.firstName || ''} ${u.lastName || ''}`.trim() || userEmail;
      }
    } catch (e) {
      console.warn('Could not fetch user profile:', e.message);
    }

    // Redirect user to frontend with user-specific token and profile
    const redirectParams = new URLSearchParams({
      token: tokenData.access_token,
      userId: userId,
      email: userEmail,
      name: userName,
    });

    res.redirect(`/?${redirectParams.toString()}`);
  } catch (err) {
    console.error('OAuth callback error:', err.message);
    res.redirect(`/?error=${encodeURIComponent(err.message)}`);
  }
};

router.get('/oauth/callback', handleOAuthCallback);
router.get('/smartsheet/callback', handleOAuthCallback);

// Validate any user's Smartsheet API token
router.post('/validate', async (req, res) => {
  const { token, accessCode } = req.body;
  if (!token) {
    return res.status(400).json({ error: 'Token is required' });
  }

  // Validate optional app access code if configured
  if (process.env.APP_ACCESS_CODE && accessCode !== process.env.APP_ACCESS_CODE) {
    return res.status(403).json({ error: 'Invalid application access code' });
  }

  try {
    const response = await fetch('https://api.smartsheet.com/2.0/users/me', {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      return res
        .status(401)
        .json({ error: 'Invalid Smartsheet token or unauthorized', details: err });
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
