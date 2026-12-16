const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/auth');
const { getDB } = require('../db');
const { getRefreshToken, getLatestUserToken, syncUserTokensToDB } = require('../tokenStore');
const {
  executeIncomingRequestsTriage,
  setIncomingKnownVersion,
  resetIncomingBaseline,
} = require('../incomingRequestsPoller');

router.use(authMiddleware);

// List all Incoming Requests configs for current user
router.get('/', (req, res) => {
  try {
    const db = getDB();
    const userId = req.smartsheetUserId;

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
    const configs = userId
      ? db.all(
          `SELECT id, sheet_id, sheet_name, event_column_id, event_column_name,
                  start_date_column_id, start_date_column_name, days_threshold, timezone,
                  last_run_at, created_at, enabled
           FROM incoming_request_configs
           WHERE user_id = ? OR user_id IS NULL
           ORDER BY created_at DESC`,
          [userId]
        )
      : db.all(
          `SELECT id, sheet_id, sheet_name, event_column_id, event_column_name,
                  start_date_column_id, start_date_column_name, days_threshold, timezone,
                  last_run_at, created_at, enabled
           FROM incoming_request_configs ORDER BY created_at DESC`
        );
    res.json({ configs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch Incoming Requests configs', details: err.message });
  }
});

// Create a new Incoming Requests config
router.post('/', async (req, res) => {
  const {
    sheetId,
    sheetName,
    eventColumnId,
    eventColumnName,
    startDateColumnId,
    startDateColumnName,
    daysThreshold = 60,
    timezone = 'UTC',
  } = req.body;

  if (!sheetId || !eventColumnId || !startDateColumnId) {
    return res.status(400).json({
      error: 'sheetId, eventColumnId, and startDateColumnId are required',
    });
  }

  const threshold = Math.max(1, parseInt(daysThreshold, 10) || 60);
  const db = getDB();

  const existing = db.get(
    'SELECT id FROM incoming_request_configs WHERE sheet_id = ? AND start_date_column_id = ?',
    [sheetId, startDateColumnId]
  );
  if (existing) {
    return res.status(409).json({
      error: 'Incoming Requests organizer is already configured for this sheet and start date column',
    });
  }

  try {
    const refreshToken = getRefreshToken(req.smartsheetToken, req.smartsheetUserId);
    const storedToken = req.smartsheetUserId ? getLatestUserToken(req.smartsheetUserId) : null;
    const result = db.run(
      `INSERT INTO incoming_request_configs (
        sheet_id, sheet_name, event_column_id, event_column_name,
        start_date_column_id, start_date_column_name, days_threshold, timezone,
        api_token, refresh_token, token_expires_at, user_id, user_email
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sheetId,
        sheetName,
        eventColumnId,
        eventColumnName,
        startDateColumnId,
        startDateColumnName,
        threshold,
        timezone || 'UTC',
        req.smartsheetToken,
        refreshToken,
        storedToken?.expires_at || null,
        req.smartsheetUserId,
        req.user?.email || null,
      ]
    );
    const configId = result.lastInsertRowid;

    db.run(
      `INSERT INTO incoming_request_logs (config_id, event_type, message) VALUES (?, 'created', ?)`,
      [
        configId,
        `Incoming Requests watcher enabled for "${sheetName}" (${threshold}-day Backlog rule on "${startDateColumnName}", ${timezone || 'UTC'})`,
      ]
    );

    const createdConfig = db.get('SELECT * FROM incoming_request_configs WHERE id = ?', [configId]);
    const runResult = await executeIncomingRequestsTriage(createdConfig);

    if (runResult.version) {
      setIncomingKnownVersion(configId, runResult.version, timezone || 'UTC');
    }

    res.status(201).json({
      config: {
        id: configId,
        sheet_id: sheetId,
        sheet_name: sheetName,
        event_column_id: eventColumnId,
        event_column_name: eventColumnName,
        start_date_column_id: startDateColumnId,
        start_date_column_name: startDateColumnName,
        days_threshold: threshold,
        timezone: timezone || 'UTC',
        enabled: 1,
        last_run_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      initialResult: runResult,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create Incoming Requests config', details: err.message });
  }
});

// Toggle enable / disable
router.patch('/:id/toggle', (req, res) => {
  try {
    const db = getDB();
    const id = Number(req.params.id);
    const config = db.get('SELECT * FROM incoming_request_configs WHERE id = ?', [id]);
    if (!config) return res.status(404).json({ error: 'Config not found' });

    const newEnabled = config.enabled ? 0 : 1;
    db.run('UPDATE incoming_request_configs SET enabled = ? WHERE id = ?', [newEnabled, id]);
    db.run(
      `INSERT INTO incoming_request_logs (config_id, event_type, message) VALUES (?, ?, ?)`,
      [
        id,
        newEnabled ? 'enabled' : 'disabled',
        `Incoming Requests watcher ${newEnabled ? 'resumed' : 'paused'} for "${config.sheet_name}"`,
      ]
    );

    if (newEnabled) resetIncomingBaseline(id);

    res.json({ enabled: !!newEnabled });
  } catch (err) {
    res.status(500).json({ error: 'Failed to toggle config', details: err.message });
  }
});

// Trigger manual triage run
router.post('/:id/run', async (req, res) => {
  try {
    const db = getDB();
    const id = Number(req.params.id);
    const config = db.get('SELECT * FROM incoming_request_configs WHERE id = ?', [id]);
    if (!config) return res.status(404).json({ error: 'Config not found' });

    if (req.smartsheetToken && req.smartsheetToken !== config.api_token) {
      const refresh = getRefreshToken(req.smartsheetToken, req.smartsheetUserId);
      db.run(
        'UPDATE incoming_request_configs SET api_token = ?, refresh_token = COALESCE(?, refresh_token), user_id = COALESCE(user_id, ?) WHERE id = ?',
        [req.smartsheetToken, refresh, req.smartsheetUserId, id]
      );
      config.api_token = req.smartsheetToken;
    }

    const result = await executeIncomingRequestsTriage(config);
    if (!result.ok) {
      return res.status(400).json({ error: result.error || 'Triage run failed' });
    }

    if (result.movedAbove === 0 && result.movedToBacklog === 0 && !result.skippedReason) {
      db.run(
        `INSERT INTO incoming_request_logs (config_id, event_type, message) VALUES (?, 'info', 'Manual check completed — all rows already in position')`,
        [id]
      );
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Failed to run Incoming Requests organizer', details: err.message });
  }
});

// Delete config
router.delete('/:id', (req, res) => {
  try {
    const db = getDB();
    const id = Number(req.params.id);
    const config = db.get('SELECT * FROM incoming_request_configs WHERE id = ?', [id]);
    if (!config) return res.status(404).json({ error: 'Config not found' });

    db.run('DELETE FROM incoming_request_logs WHERE config_id = ?', [id]);
    db.run('DELETE FROM incoming_request_configs WHERE id = ?', [id]);
    resetIncomingBaseline(id);

    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete config', details: err.message });
  }
});

// Activity logs for Incoming Requests
router.get('/logs', (req, res) => {
  try {
    const db = getDB();
    const userId = req.smartsheetUserId;
    const logs = userId
      ? db.all(
          `SELECT l.*, c.sheet_name, c.start_date_column_name
           FROM incoming_request_logs l
           LEFT JOIN incoming_request_configs c ON l.config_id = c.id
           WHERE c.user_id = ? OR c.user_id IS NULL
           ORDER BY l.created_at DESC
           LIMIT 50`,
          [userId]
        )
      : db.all(
          `SELECT l.*, c.sheet_name, c.start_date_column_name
           FROM incoming_request_logs l
           LEFT JOIN incoming_request_configs c ON l.config_id = c.id
           ORDER BY l.created_at DESC
           LIMIT 50`
        );
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch logs', details: err.message });
  }
});

module.exports = router;
