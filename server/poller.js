const { getDB } = require('./db');
const { normalizeDirection } = require('./utils');
const { organizeHierarchicalRows } = require('./sectionOrganizer');
const { refreshAccessToken } = require('./tokenStore');

let pollingInterval = null;
// Track sheetId -> lastKnownVersion
const lastVersionMap = new Map();

async function checkAndSort(config) {
  try {
    const knownVersion = lastVersionMap.get(config.sheet_id);

    // 1. Efficient check using ifVersionAfter
    const url = knownVersion !== undefined
      ? `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}?ifVersionAfter=${knownVersion}`
      : `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}?pageSize=1`;

    let sheetRes = await fetch(url, {
      headers: { Authorization: `Bearer ${config.api_token}` },
    });

    // If token expired (401), try to refresh it automatically
    if (sheetRes.status === 401 && config.refresh_token) {
      console.log(`  🔄 Token expired for "${config.sheet_name}" — attempting refresh...`);
      const newTokens = await refreshAccessToken(config.refresh_token);
      if (newTokens) {
        const db = getDB();
        db.run(
          'UPDATE configs SET api_token = ?, refresh_token = ? WHERE id = ?',
          [newTokens.accessToken, newTokens.refreshToken, config.id]
        );
        config.api_token = newTokens.accessToken;
        config.refresh_token = newTokens.refreshToken;
        db.run(
          `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'info', 'OAuth token refreshed automatically')`,
          [config.id]
        );
        // Retry with new token
        return checkAndSort(config);
      } else {
        console.error(`  ❌ Token refresh failed for "${config.sheet_name}" — user needs to re-authenticate`);
        const db = getDB();
        db.run(
          `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'error', 'Token expired and refresh failed. Please re-authenticate via OAuth.')`,
          [config.id]
        );
        return;
      }
    }

    if (!sheetRes.ok) {
      console.error(`  ❌ Failed to check sheet "${config.sheet_name}": HTTP ${sheetRes.status}`);
      return;
    }

    const sheetData = await sheetRes.json();
    const currentVersion = Number(sheetData.version);

    if (isNaN(currentVersion)) {
      return;
    }

    // Baseline initialization: if we don't know the version yet
    if (knownVersion === undefined) {
      lastVersionMap.set(config.sheet_id, currentVersion);
      // If the sheet has never been sorted, sort it once now
      if (!config.last_sorted_at) {
        console.log(`  🚀 Performing initial sort for "${config.sheet_name}" at version ${currentVersion}`);
        await executeSort(config);
      }
      return;
    }

    // If currentVersion is not strictly greater than our known version, no save occurred
    if (currentVersion <= knownVersion) {
      return;
    }

    console.log(
      `  🔄 Save detected in "${config.sheet_name}" (v${knownVersion} → v${currentVersion}) — sorting by "${config.column_name}"`
    );

    await executeSort(config);
  } catch (err) {
    console.error(`  ❌ Polling error for "${config.sheet_name}":`, err.message);
  }
}

async function executeSort(config) {
  const direction = normalizeDirection(config.direction);
  const db = getDB();

  // 1. Relocate any misplaced rows into their proper Year/Month sections
  try {
    const orgResult = await organizeHierarchicalRows(config);
    if (orgResult?.moved > 0) {
      console.log(`  📁 Placed ${orgResult.moved} row(s) into their respective Year & Month sections`);
    }
  } catch (err) {
    console.warn('  ⚠️ Section organizer notice:', err.message);
  }

  // 2. Perform the sort
  const sortRes = await fetch(
    `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}/sort`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.api_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sortCriteria: [
          { columnId: Number(config.column_id), direction },
        ],
      }),
    }
  );

  const sortData = await sortRes.json().catch(() => ({}));

  if (sortRes.ok) {
    // The sort endpoint returns the updated sheet directly with its new version
    const finalVersion = Number(sortData.version);
    if (!isNaN(finalVersion)) {
      lastVersionMap.set(config.sheet_id, finalVersion);
    }

    db.run('UPDATE configs SET last_sorted_at = datetime("now") WHERE id = ?', [config.id]);
    db.run(
      `INSERT INTO activity_logs (config_id, event_type, message)
       VALUES (?, 'sorted', 'Auto-sorted (save detected: version incremented to v${finalVersion || 'latest'})')`,
      [config.id]
    );
    console.log(`  ✅ Sheet "${config.sheet_name}" sorted successfully (v${finalVersion || 'latest'})`);
    return { ok: true, version: finalVersion };
  } else {
    // In case of error, update known version so we don't hammer the API in a loop
    const sheetCheck = await fetch(`https://api.smartsheet.com/2.0/sheets/${config.sheet_id}?pageSize=1`, {
      headers: { Authorization: `Bearer ${config.api_token}` },
    }).then(r => r.json()).catch(() => ({}));

    if (sheetCheck.version) {
      lastVersionMap.set(config.sheet_id, Number(sheetCheck.version));
    }

    const errMsg = sortData.message || JSON.stringify(sortData);
    db.run(
      `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'error', ?)`,
      [config.id, `Sort failed: ${errMsg}`]
    );
    console.error(`  ❌ Sort failed for "${config.sheet_name}":`, errMsg);
    return { ok: false, error: sortData };
  }
}

async function pollOnce() {
  try {
    const db = getDB();
    const configs = db.all('SELECT * FROM configs WHERE enabled = 1');

    if (configs.length === 0) return;

    for (const config of configs) {
      await checkAndSort(config);
    }
  } catch (err) {
    console.error('  ❌ Polling cycle error:', err.message);
  }
}

function startPolling(intervalSeconds = 5) {
  if (pollingInterval) return;

  console.log(`  🔁 Polling mode active — checking for saves every ${intervalSeconds}s`);

  // First poll after 1s
  setTimeout(() => pollOnce(), 1000);

  pollingInterval = setInterval(pollOnce, intervalSeconds * 1000);
}

function stopPolling() {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
}

function setKnownVersion(sheetId, version) {
  if (version !== undefined && !isNaN(Number(version))) {
    lastVersionMap.set(sheetId, Number(version));
  }
}

function resetBaseline(sheetId) {
  lastVersionMap.delete(sheetId);
}

module.exports = { startPolling, stopPolling, resetBaseline, setKnownVersion, executeSort, pollOnce };
