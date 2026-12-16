const { getDB } = require('./db');
const { normalizeDirection } = require('./utils');
const { organizeHierarchicalRows } = require('./sectionOrganizer');
const { refreshConfigToken, getLatestUserToken } = require('./tokenStore');

let pollingInterval = null;
// Track sheetId -> lastKnownVersion
const lastVersionMap = new Map();
// Throttle 401 log spam: configId -> timestamp
const lastAuthErrorAt = new Map();

async function ensureFreshToken(config) {
  if (config.user_id) {
    const latest = getLatestUserToken(config.user_id);
    if (latest?.access_token && latest.access_token !== config.api_token) {
      config.api_token = latest.access_token;
      config.refresh_token = latest.refresh_token || config.refresh_token;
      config.token_expires_at = latest.expires_at || config.token_expires_at;
    }
  }

  // Proactive refresh if token_expires_at is within 5 minutes
  if (config.token_expires_at) {
    const expMs = Date.parse(config.token_expires_at);
    if (!isNaN(expMs) && expMs < Date.now() + 5 * 60 * 1000) {
      const fresh = await refreshConfigToken(config);
      if (fresh) {
        config.api_token = fresh.accessToken;
        config.refresh_token = fresh.refreshToken;
        config.token_expires_at = fresh.expiresAtIso;
      }
    }
  }
}

async function checkAndSort(config, isRetry = false) {
  try {
    await ensureFreshToken(config);

    const knownVersion = lastVersionMap.get(config.sheet_id);

    // 1. Efficient check using ifVersionAfter
    const url = knownVersion !== undefined
      ? `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}?ifVersionAfter=${knownVersion}`
      : `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}?pageSize=1`;

    const sheetRes = await fetch(url, {
      headers: { Authorization: `Bearer ${config.api_token}` },
    });

    // If token expired/unauthorized (401), try refreshing with lock (or adopt newer DB token)
    if (sheetRes.status === 401) {
      if (!isRetry) {
        const fresh = await refreshConfigToken(config);
        if (fresh) {
          config.api_token = fresh.accessToken;
          config.refresh_token = fresh.refreshToken;
          config.token_expires_at = fresh.expiresAtIso;
          lastAuthErrorAt.delete(config.id);
          return checkAndSort(config, true);
        }
      }

      const lastErr = lastAuthErrorAt.get(config.id) || 0;
      if (Date.now() - lastErr > 30 * 60 * 1000) {
        lastAuthErrorAt.set(config.id, Date.now());
        console.error(`  ❌ Auth expired (HTTP 401) for "${config.sheet_name}" — user needs to sign in again with Smartsheet.`);
        const db = getDB();
        db.run(
          `INSERT INTO activity_logs (config_id, event_type, message) VALUES (?, 'error', 'Smartsheet token expired (401). Please Sign Out and Sign in with Smartsheet again to resume.')`,
          [config.id]
        );
      }
      return;
    }

    lastAuthErrorAt.delete(config.id);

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
