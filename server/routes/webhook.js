const express = require('express');
const router = express.Router();
const { getDB } = require('../db');
const { normalizeDirection } = require('../utils');
const { organizeHierarchicalRows } = require('../sectionOrganizer');

const sortDebounce = new Map();
const DEBOUNCE_MS = 3000;

router.post('/callback', async (req, res) => {
  const challenge = req.headers['smartsheet-hook-challenge'];
  if (challenge) {
    console.log('  🔑 Webhook CRC challenge received — responding');
    return res.status(200).json({ smartsheetHookResponse: challenge });
  }

  res.status(200).json({ status: 'received' });

  try {
    const { webhookId, events } = req.body;
    if (!webhookId || !events || events.length === 0) return;

    const db = getDB();
    const config = db.get(
      'SELECT * FROM configs WHERE webhook_id = ? AND enabled = 1',
      [webhookId.toString()]
    );

    if (!config) return;

    const hasRowChange = events.some(
      (e) => e.objectType === 'row' && ['created', 'updated'].includes(e.eventType)
    );

    if (!hasRowChange) return;

    const lastSort = sortDebounce.get(config.id);
    if (lastSort && Date.now() - lastSort < DEBOUNCE_MS) {
      return;
    }
    sortDebounce.set(config.id, Date.now());

    const direction = normalizeDirection(config.direction);
    console.log(
      `  🔄 Auto-sorting "${config.sheet_name}" by "${config.column_name}" (${direction})`
    );

    // Relocate any misplaced rows into their respective sections before sorting
    await organizeHierarchicalRows(config);

    const sortRes = await fetch(
      `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}/sort`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.api_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sortCriteria: [{ columnId: Number(config.column_id), direction }],
        }),
      }
    );

    if (sortRes.ok) {
      db.run('UPDATE configs SET last_sorted_at = datetime("now") WHERE id = ?', [config.id]);
      db.run(
        `INSERT INTO activity_logs (config_id, event_type, message)
         VALUES (?, 'sorted', 'Auto-sorted via webhook (row change detected)')`,
        [config.id]
      );
      console.log(`  ✅ Sheet "${config.sheet_name}" sorted successfully`);
    } else {
      const errText = await sortRes.text();
      db.run(
        `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'error', ?)`,
        [config.id, `Sort failed: ${errText}`]
      );
      console.error(`  ❌ Sort failed for "${config.sheet_name}":`, errText);
    }
  } catch (err) {
    console.error('  ❌ Webhook processing error:', err.message);
  }
});

module.exports = router;
