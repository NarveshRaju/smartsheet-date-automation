const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/auth');
const { getDB } = require('../db');
const { resetBaseline, setKnownVersion, executeSort } = require('../poller');
const { normalizeDirection } = require('../utils');
const { organizeHierarchicalRows } = require('../sectionOrganizer');
const { getRefreshToken, getLatestUserToken, syncUserTokensToDB } = require('../tokenStore');

router.use(authMiddleware);

// List all configs for the current user
router.get('/', (req, res) => {
  try {
    const db = getDB();
    const userId = req.smartsheetUserId;

    // If the user is currently logged in with a valid token, heal any stale tokens on their configs
    if (userId && req.smartsheetToken) {
      const stored = getLatestUserToken(userId);
      const refresh = getRefreshToken(req.smartsheetToken, userId);
      syncUserTokensToDB({
        userId,
        accessToken: req.smartsheetToken,
        refreshToken: refresh,
        expiresAtIso: stored?.expires_at || null,
        onlyIfMissingRefresh: !refresh,
      });
    }
    // Multi-user isolation: users only see configs they created (or unassigned legacy configs)
    const configs = userId
      ? db.all(
          `SELECT id, sheet_id, sheet_name, column_id, column_name, direction,
                  webhook_id, last_sorted_at, created_at, enabled
           FROM configs
           WHERE user_id = ? OR user_id IS NULL
           ORDER BY created_at DESC`,
          [userId]
        )
      : db.all(
          `SELECT id, sheet_id, sheet_name, column_id, column_name, direction,
                  webhook_id, last_sorted_at, created_at, enabled
           FROM configs ORDER BY created_at DESC`
        );
    res.json({ configs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch configs', details: err.message });
  }
});

// Create a new config
router.post('/', async (req, res) => {
  const { sheetId, sheetName, columnId, columnName, direction = 'ASCENDING' } = req.body;

  if (!sheetId || !columnId) {
    return res.status(400).json({ error: 'sheetId and columnId are required' });
  }

  const normalizedDirection = normalizeDirection(direction);
  const db = getDB();
  const useWebhooks = req.app.get('useWebhooks');

  // Check for duplicate
  const existing = db.get(
    'SELECT id FROM configs WHERE sheet_id = ? AND column_id = ?',
    [sheetId, columnId]
  );
  if (existing) {
    return res.status(409).json({ error: 'Auto-sort already configured for this sheet and column' });
  }

  try {
    let webhookId = null;
    let webhookEnabled = false;

    // Only create webhook if PUBLIC_URL is set
    if (useWebhooks) {
      const baseUrl = process.env.PUBLIC_URL;
      const callbackUrl = `${baseUrl}/api/webhook/callback`;

      const webhookRes = await fetch('https://api.smartsheet.com/2.0/webhooks', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${req.smartsheetToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: `Auto-Sort: ${sheetName || sheetId}`,
          callbackUrl,
          scope: 'sheet',
          scopeObjectId: Number(sheetId),
          events: ['*.*'],
          version: 1,
        }),
      });

      if (!webhookRes.ok) {
        const err = await webhookRes.json().catch(() => ({}));
        return res.status(400).json({ error: 'Failed to create Smartsheet webhook', details: err });
      }

      const webhook = await webhookRes.json();
      webhookId = webhook.result.id.toString();

      // Enable the webhook
      const enableRes = await fetch(
        `https://api.smartsheet.com/2.0/webhooks/${webhookId}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${req.smartsheetToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ enabled: true }),
        }
      );
      webhookEnabled = enableRes.ok;
    }

    // Save config to database (tied to user_id for multi-user isolation)
    const refreshToken = getRefreshToken(req.smartsheetToken, req.smartsheetUserId);
    const storedToken = req.smartsheetUserId ? getLatestUserToken(req.smartsheetUserId) : null;
    const result = db.run(
      `INSERT INTO configs (sheet_id, sheet_name, column_id, column_name, direction, webhook_id, api_token, refresh_token, token_expires_at, user_id, user_email)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [sheetId, sheetName, columnId, columnName, normalizedDirection, webhookId, req.smartsheetToken, refreshToken, storedToken?.expires_at || null, req.smartsheetUserId, req.user?.email || null]
    );
    const configId = result.lastInsertRowid;

    // Log creation
    const mode = useWebhooks ? 'webhook' : 'polling';
    db.run(
      `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'created', ?)`,
      [configId, `Auto-sort configured for "${sheetName}" by "${columnName}" (${normalizedDirection}) [${mode} mode]`]
    );

    // Perform initial sort
    const sortRes = await fetch(
      `https://api.smartsheet.com/2.0/sheets/${sheetId}/sort`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${req.smartsheetToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sortCriteria: [{ columnId: Number(columnId), direction: normalizedDirection }],
        }),
      }
    );

    let initialSortDone = false;
    if (sortRes.ok) {
      initialSortDone = true;
      const sortData = await sortRes.json().catch(() => ({}));
      db.run('UPDATE configs SET last_sorted_at = datetime("now") WHERE id = ?', [configId]);
      db.run(
        `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'sorted', 'Initial sort performed')`,
        [configId]
      );
      if (sortData.version) {
        setKnownVersion(sheetId, sortData.version);
      }
    } else {
      resetBaseline(sheetId);
    }

    res.status(201).json({
      config: {
        id: configId,
        sheet_id: sheetId,
        sheet_name: sheetName,
        column_id: columnId,
        column_name: columnName,
        direction: normalizedDirection,
        webhook_id: webhookId,
        enabled: 1,
        last_sorted_at: initialSortDone ? new Date().toISOString() : null,
        created_at: new Date().toISOString(),
      },
      mode,
      webhookEnabled,
      initialSortDone,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create config', details: err.message });
  }
});

// Toggle enable / disable
router.patch('/:id/toggle', (req, res) => {
  try {
    const db = getDB();
    const config = db.get('SELECT * FROM configs WHERE id = ?', [Number(req.params.id)]);
    if (!config) return res.status(404).json({ error: 'Config not found' });

    const newEnabled = config.enabled ? 0 : 1;
    db.run('UPDATE configs SET enabled = ? WHERE id = ?', [newEnabled, Number(req.params.id)]);
    db.run(
      `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, ?, ?)`,
      [
        Number(req.params.id),
        newEnabled ? 'enabled' : 'disabled',
        `Auto-sort ${newEnabled ? 'enabled' : 'disabled'} for "${config.sheet_name}"`,
      ]
    );

    if (newEnabled) resetBaseline(config.sheet_id);

    res.json({ enabled: !!newEnabled });
  } catch (err) {
    res.status(500).json({ error: 'Failed to toggle config', details: err.message });
  }
});

// Trigger manual sort
router.post('/:id/sort', async (req, res) => {
  try {
    const db = getDB();
    const config = db.get('SELECT * FROM configs WHERE id = ?', [Number(req.params.id)]);
    if (!config) return res.status(404).json({ error: 'Config not found' });

    const direction = normalizeDirection(config.direction);

    // Use the caller's live valid Smartsheet token if present and persist it on the config
    const activeToken = req.smartsheetToken || config.api_token;
    if (req.smartsheetToken && req.smartsheetToken !== config.api_token) {
      const refresh = getRefreshToken(req.smartsheetToken, req.smartsheetUserId);
      db.run(
        'UPDATE configs SET api_token = ?, refresh_token = COALESCE(?, refresh_token), user_id = COALESCE(user_id, ?) WHERE id = ?',
        [req.smartsheetToken, refresh, req.smartsheetUserId, config.id]
      );
      config.api_token = req.smartsheetToken;
    }

    // Relocate any misplaced rows into their respective sections before sorting
    await organizeHierarchicalRows(config);

    const sortRes = await fetch(
      `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}/sort`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sortCriteria: [{ columnId: Number(config.column_id), direction }],
        }),
      }
    );

    const sortData = await sortRes.json().catch(() => ({}));

    if (!sortRes.ok) {
      db.run(
        `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'error', ?)`,
        [config.id, `Manual sort failed: ${JSON.stringify(sortData)}`]
      );
      return res.status(400).json({ error: 'Sort failed', details: sortData });
    }

    db.run('UPDATE configs SET last_sorted_at = datetime("now") WHERE id = ?', [config.id]);
    db.run(
      `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'sorted', 'Manual sort triggered')`,
      [config.id]
    );

    if (sortData.version) {
      setKnownVersion(config.sheet_id, sortData.version);
    } else {
      resetBaseline(config.sheet_id);
    }

    res.json({ sorted: true, version: sortData.version });
  } catch (err) {
    res.status(500).json({ error: 'Sort failed', details: err.message });
  }
});

// Delete a config
router.delete('/:id', async (req, res) => {
  try {
    const db = getDB();
    const config = db.get('SELECT * FROM configs WHERE id = ?', [Number(req.params.id)]);
    if (!config) return res.status(404).json({ error: 'Config not found' });

    if (config.webhook_id) {
      try {
        await fetch(`https://api.smartsheet.com/2.0/webhooks/${config.webhook_id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${config.api_token}` },
        });
      } catch (e) {
        console.warn('Failed to delete webhook from Smartsheet:', e.message);
      }
    }

    db.run('DELETE FROM activity_logs WHERE config_id = ?', [Number(req.params.id)]);
    db.run('DELETE FROM configs WHERE id = ?', [Number(req.params.id)]);
    resetBaseline(config.sheet_id);

    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete config', details: err.message });
  }
});

// Get activity logs (isolated per user)
router.get('/logs', (req, res) => {
  try {
    const db = getDB();
    const userId = req.smartsheetUserId;
    const logs = userId
      ? db.all(
          `SELECT l.*, c.sheet_name, c.column_name
           FROM activity_logs l
           LEFT JOIN configs c ON l.config_id = c.id
           WHERE c.user_id = ? OR c.user_id IS NULL
           ORDER BY l.created_at DESC
           LIMIT 50`,
          [userId]
        )
      : db.all(
          `SELECT l.*, c.sheet_name, c.column_name
           FROM activity_logs l
           LEFT JOIN configs c ON l.config_id = c.id
           ORDER BY l.created_at DESC
           LIMIT 50`
        );
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch logs', details: err.message });
  }
});

module.exports = router;
