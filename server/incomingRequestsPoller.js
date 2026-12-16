const { getDB } = require('./db');
const { organizeIncomingRequests, getTodayDateString } = require('./incomingRequestsOrganizer');
const { refreshConfigToken, getLatestUserToken } = require('./tokenStore');

let pollingInterval = null;
// Track config.id -> { version, lastCheckedDate }
const stateMap = new Map();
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

async function checkAndOrganize(config, isRetry = false) {
  try {
    await ensureFreshToken(config);

    const state = stateMap.get(config.id);
    const knownVersion = state?.version;
    const todayStr = getTodayDateString(config.timezone || 'UTC');
    const lastRunDate = config.last_run_at ? config.last_run_at.substring(0, 10) : null;

    // Trigger daily re-evaluation whenever the calendar date changes (in memory OR across restarts)
    const isNewDay = state
      ? state.lastCheckedDate !== todayStr
      : !lastRunDate || lastRunDate !== todayStr;

    const url =
      knownVersion !== undefined && !isNewDay
        ? `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}?ifVersionAfter=${knownVersion}`
        : `https://api.smartsheet.com/2.0/sheets/${config.sheet_id}`;

    const sheetRes = await fetch(url, {
      headers: { Authorization: `Bearer ${config.api_token}` },
    });

    // Refresh expired OAuth token safely with lock
    if (sheetRes.status === 401) {
      if (!isRetry) {
        const fresh = await refreshConfigToken(config);
        if (fresh) {
          config.api_token = fresh.accessToken;
          config.refresh_token = fresh.refreshToken;
          config.token_expires_at = fresh.expiresAtIso;
          lastAuthErrorAt.delete(config.id);
          return checkAndOrganize(config, true);
        }
      }

      const lastErr = lastAuthErrorAt.get(config.id) || 0;
      if (Date.now() - lastErr > 30 * 60 * 1000) {
        lastAuthErrorAt.set(config.id, Date.now());
        console.error(`  ❌ [Incoming Requests] Auth expired (HTTP 401) for "${config.sheet_name}" — user needs to sign in again.`);
        const db = getDB();
        db.run(
          `INSERT INTO incoming_request_logs (config_id, event_type, message) VALUES (?, 'error', 'Smartsheet token expired (401). Please Sign Out and Sign in with Smartsheet again to resume.')`,
          [config.id]
        );
      }
      return;
    }

    lastAuthErrorAt.delete(config.id);

    if (!sheetRes.ok) {
      console.error(`  ❌ [Incoming Requests] Failed to check "${config.sheet_name}": HTTP ${sheetRes.status}`);
      return;
    }

    const sheetData = await sheetRes.json();
    const currentVersion = Number(sheetData.version);
    if (isNaN(currentVersion)) return;

    // First poll after startup: run triage if never run OR if it's a new calendar day since last run
    if (knownVersion === undefined) {
      stateMap.set(config.id, { version: currentVersion, lastCheckedDate: todayStr });
      if (isNewDay) {
        console.log(`  📅 [Incoming Requests] Running daily ${config.days_threshold || 60}-day check for "${config.sheet_name}" (${todayStr})`);
        await executeIncomingRequestsTriage(config, sheetData.rows ? sheetData : null);
      }
      return;
    }

    // Nothing changed and same calendar day -> skip
    if (currentVersion <= knownVersion && !isNewDay) {
      return;
    }

    console.log(
      `  🔄 [Incoming Requests] ${isNewDay ? `Daily ${config.days_threshold || 60}-day check (${todayStr})` : `Change detected (v${knownVersion} → v${currentVersion})`} in "${config.sheet_name}"`
    );

    await executeIncomingRequestsTriage(config, sheetData.rows ? sheetData : null);
  } catch (err) {
    console.error(`  ❌ [Incoming Requests] Polling error for "${config.sheet_name}":`, err.message);
  }
}

async function executeIncomingRequestsTriage(config, prefetchedSheet = null) {
  const db = getDB();
  try {
    const result = await organizeIncomingRequests(config, prefetchedSheet);
    const todayStr = getTodayDateString(config.timezone || 'UTC');

    if (result.version !== undefined && !isNaN(Number(result.version))) {
      stateMap.set(config.id, { version: Number(result.version), lastCheckedDate: todayStr });
    }

    const totalMoved = result.movedAbove + result.movedToBacklog;
    db.run('UPDATE incoming_request_configs SET last_run_at = ? WHERE id = ?', [
      `${todayStr} ${new Date().toISOString().substring(11, 19)}`,
      config.id,
    ]);

    if (result.skippedReason) {
      db.run(
        `INSERT INTO incoming_request_logs (config_id, event_type, message) VALUES (?, 'info', ?)`,
        [config.id, result.skippedReason]
      );
    } else if (totalMoved > 0) {
      const parts = [];
      const newlyMovedAbove = result.movedAbove - result.promotedFromBacklog;
      if (newlyMovedAbove > 0) parts.push(`${newlyMovedAbove} placed above Backlog`);
      if (result.promotedFromBacklog > 0) parts.push(`${result.promotedFromBacklog} promoted from Backlog`);
      if (result.movedToBacklog > 0) parts.push(`${result.movedToBacklog} moved into Backlog (> ${config.days_threshold || 60}d)`);
      const summary = parts.join(', ');

      db.run(
        `INSERT INTO incoming_request_logs (config_id, event_type, message) VALUES (?, 'organized', ?)`,
        [config.id, summary]
      );
      console.log(`  ✅ [Incoming Requests] "${config.sheet_name}": ${summary}`);
    }

    return { ok: true, ...result };
  } catch (err) {
    db.run(
      `INSERT INTO incoming_request_logs (config_id, event_type, message) VALUES (?, 'error', ?)`,
      [config.id, `Failed: ${err.message}`]
    );
    console.error(`  ❌ [Incoming Requests] Error for "${config.sheet_name}":`, err.message);
    return { ok: false, error: err.message };
  }
}

async function pollOnce() {
  try {
    const db = getDB();
    const configs = db.all('SELECT * FROM incoming_request_configs WHERE enabled = 1');
    if (configs.length === 0) return;

    for (const config of configs) {
      await checkAndOrganize(config);
    }
  } catch (err) {
    console.error('  ❌ [Incoming Requests] Polling cycle error:', err.message);
  }
}

function startIncomingRequestsPolling(intervalSeconds = 5) {
  if (pollingInterval) return;
  console.log(`  📥 Incoming Requests watcher active — checking every ${intervalSeconds}s`);
  setTimeout(() => pollOnce(), 1500);
  pollingInterval = setInterval(pollOnce, intervalSeconds * 1000);
}

function setIncomingKnownVersion(configId, version, timezone = 'UTC') {
  if (version !== undefined && !isNaN(Number(version))) {
    stateMap.set(configId, { version: Number(version), lastCheckedDate: getTodayDateString(timezone) });
  }
}

function resetIncomingBaseline(configId) {
  stateMap.delete(configId);
}

module.exports = {
  startIncomingRequestsPolling,
  executeIncomingRequestsTriage,
  setIncomingKnownVersion,
  resetIncomingBaseline,
};
