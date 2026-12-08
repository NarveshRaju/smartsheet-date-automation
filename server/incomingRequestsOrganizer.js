/**
 * Incoming Requests Organizer (Separate Section)
 *
 * Rules for rows inside the "INCOMING REQUESTS" parent row:
 * 1. Direct children of "INCOMING REQUESTS" (excluding "Backlog"):
 *    - If Start Date is within the next N days (default 60, i.e., <= today + 60 days):
 *      ensure row is placed ABOVE "Backlog" (still under "INCOMING REQUESTS").
 *    - If Start Date is beyond N days (> today + 60 days):
 *      move row BELOW "Backlog" and indent it (make it a child of "Backlog").
 * 2. Rows currently inside "Backlog" (children of "Backlog"):
 *    - If Start Date is within the next N days (<= today + 60 days):
 *      promote it out of "Backlog" and place it ABOVE "Backlog" (still under "INCOMING REQUESTS").
 *
 * Note: All moves use PUT /sheets/{id}/rows on existing row IDs, so attachments,
 * conversations/comments, and child sub-rows move with each row automatically.
 */

function parseDateUTC(dateVal) {
  if (!dateVal || typeof dateVal !== 'string') return null;
  const match = dateVal.substring(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  return Date.UTC(year, month - 1, day);
}

function getTodayUTC() {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function getCellText(row, columnId) {
  const cell = row.cells?.find((c) => Number(c.columnId) === Number(columnId));
  if (!cell) return '';
  const val = cell.displayValue !== undefined && cell.displayValue !== null ? cell.displayValue : cell.value;
  return String(val ?? '').trim();
}

function getCellValue(row, columnId) {
  const cell = row.cells?.find((c) => Number(c.columnId) === Number(columnId));
  return cell?.value ?? null;
}

async function organizeIncomingRequests(config, prefetchedSheet = null) {
  let sheetData = prefetchedSheet;
  if (!sheetData || !sheetData.rows) {
    const res = await fetch(`https://api.smartsheet.com/2.0/sheets/${config.sheet_id}`, {
      headers: { Authorization: `Bearer ${config.api_token}` },
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Smartsheet HTTP ${res.status}: ${errText}`);
    }
    sheetData = await res.json();
  }

  const rows = sheetData.rows || [];
  if (rows.length === 0) {
    return { movedAbove: 0, movedToBacklog: 0, promotedFromBacklog: 0, version: sheetData.version };
  }

  // Determine Event Name column (configured column, or "Event Name", or primary column)
  let eventColId = Number(config.event_column_id);
  if (!eventColId) {
    const fallbackCol =
      sheetData.columns?.find((c) => c.title?.trim().toLowerCase() === 'event name') ||
      sheetData.columns?.find((c) => c.primary);
    eventColId = fallbackCol?.id;
  }

  const dateColId = Number(config.start_date_column_id);
  const thresholdDays = Number(config.days_threshold) || 60;

  // 1. Find the "INCOMING REQUESTS" row
  const incomingRow = rows.find(
    (r) => getCellText(r, eventColId).toUpperCase() === 'INCOMING REQUESTS'
  );

  if (!incomingRow) {
    return {
      movedAbove: 0,
      movedToBacklog: 0,
      promotedFromBacklog: 0,
      skippedReason: '"INCOMING REQUESTS" row not found',
      version: sheetData.version,
    };
  }

  // 2. Find the "Backlog" row inside "INCOMING REQUESTS"
  const backlogRow = rows.find(
    (r) =>
      Number(r.parentId) === Number(incomingRow.id) &&
      getCellText(r, eventColId).toUpperCase() === 'BACKLOG'
  );

  if (!backlogRow) {
    return {
      movedAbove: 0,
      movedToBacklog: 0,
      promotedFromBacklog: 0,
      skippedReason: '"Backlog" row not found inside "INCOMING REQUESTS"',
      version: sheetData.version,
    };
  }

  const todayMs = getTodayUTC();
  const MS_PER_DAY = 24 * 60 * 60 * 1000;

  const moveAboveBacklog = [];
  const moveIntoBacklog = [];
  let promotedFromBacklogCount = 0;

  for (const r of rows) {
    if (Number(r.id) === Number(incomingRow.id) || Number(r.id) === Number(backlogRow.id)) {
      continue;
    }

    const isDirectChildOfIncoming = Number(r.parentId) === Number(incomingRow.id);
    const isInsideBacklog = Number(r.parentId) === Number(backlogRow.id);

    if (!isDirectChildOfIncoming && !isInsideBacklog) {
      continue;
    }

    const rawDate = getCellValue(r, dateColId);
    const rowDateMs = parseDateUTC(typeof rawDate === 'string' ? rawDate : String(rawDate || ''));
    if (rowDateMs === null) {
      continue;
    }

    const diffDays = Math.round((rowDateMs - todayMs) / MS_PER_DAY);
    const isWithinWindow = diffDays <= thresholdDays;
    const eventLabel = getCellText(r, eventColId) || `Row ${r.rowNumber}`;

    if (isDirectChildOfIncoming) {
      if (isWithinWindow) {
        // Must be above Backlog (same parent = INCOMING REQUESTS, rowNumber < backlogRow.rowNumber)
        if (r.rowNumber > backlogRow.rowNumber) {
          console.log(
            `  ⬆️ [Incoming Requests] Moving "${eventLabel}" (${diffDays}d) above Backlog`
          );
          moveAboveBacklog.push({
            id: r.id,
            siblingId: backlogRow.id,
            above: true,
          });
        }
      } else {
        // Beyond threshold days -> move below Backlog & indent under Backlog
        console.log(
          `  📥 [Incoming Requests] Moving "${eventLabel}" (${diffDays}d > ${thresholdDays}d) into Backlog`
        );
        moveIntoBacklog.push({
          id: r.id,
          parentId: backlogRow.id,
          toBottom: true,
        });
      }
    } else if (isInsideBacklog) {
      if (isWithinWindow) {
        // Inside Backlog, but now within next 60 days -> promote above Backlog inside INCOMING REQUESTS
        console.log(
          `  ⬆️ [Incoming Requests] Promoting "${eventLabel}" (${diffDays}d <= ${thresholdDays}d) from Backlog to above Backlog`
        );
        moveAboveBacklog.push({
          id: r.id,
          siblingId: backlogRow.id,
          above: true,
        });
        promotedFromBacklogCount++;
      }
    }
  }

  let latestVersion = sheetData.version;
  let movedAboveCount = 0;
  let movedToBacklogCount = 0;

  // Smartsheet requires separate PUT calls for different location specifier types
  if (moveAboveBacklog.length > 0) {
    const res = await fetch(`https://api.smartsheet.com/2.0/sheets/${config.sheet_id}/rows`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${config.api_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(moveAboveBacklog),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Failed to move rows above Backlog: ${errText}`);
    }
    const data = await res.json().catch(() => ({}));
    if (data.version) latestVersion = data.version;
    movedAboveCount = moveAboveBacklog.length;
  }

  if (moveIntoBacklog.length > 0) {
    const res = await fetch(`https://api.smartsheet.com/2.0/sheets/${config.sheet_id}/rows`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${config.api_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(moveIntoBacklog),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Failed to move rows into Backlog: ${errText}`);
    }
    const data = await res.json().catch(() => ({}));
    if (data.version) latestVersion = data.version;
    movedToBacklogCount = moveIntoBacklog.length;
  }

  // Fetch final version if Smartsheet didn't include version in PUT response
  if (movedAboveCount > 0 || movedToBacklogCount > 0) {
    const vRes = await fetch(`https://api.smartsheet.com/2.0/sheets/${config.sheet_id}?pageSize=1`, {
      headers: { Authorization: `Bearer ${config.api_token}` },
    });
    if (vRes.ok) {
      const vData = await vRes.json().catch(() => ({}));
      if (vData.version) latestVersion = vData.version;
    }
  }

  return {
    movedAbove: movedAboveCount,
    movedToBacklog: movedToBacklogCount,
    promotedFromBacklog: promotedFromBacklogCount,
    version: latestVersion,
  };
}

module.exports = { organizeIncomingRequests };
