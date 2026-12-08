/**
 * Incoming Requests Organizer (Separate Section)
 *
 * Supports two Smartsheet layouts for "INCOMING REQUESTS" and "Backlog":
 *   Layout A (Indented): "Backlog" is a child of "INCOMING REQUESTS", and new rows are children of "INCOMING REQUESTS".
 *   Layout B (Section Banner): "INCOMING REQUESTS" is a header row and "Backlog" is a sibling row below it;
 *     new rows are added below "INCOMING REQUESTS" / "Backlog" at the same hierarchy level.
 *
 * Rules:
 * 1. Rows in the "INCOMING REQUESTS" section (excluding "Backlog"):
 *    - Start Date within next N days (<= today + N days): placed ABOVE "Backlog" (still in "INCOMING REQUESTS").
 *    - Start Date beyond N days (> today + N days): moved BELOW "Backlog" and indented inside "Backlog".
 * 2. Rows inside "Backlog" (children of "Backlog"):
 *    - Start Date within next N days (<= today + N days): promoted ABOVE "Backlog" (still in "INCOMING REQUESTS").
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

function getTodayDateString(timeZone = 'UTC') {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().substring(0, 10);
  }
}

function getTodayUTC(timeZone = 'UTC') {
  return parseDateUTC(getTodayDateString(timeZone));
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

function isLikelyNewSectionHeader(row, eventText, rawDate, parentIdsWithChildren) {
  if (parentIdsWithChildren.has(Number(row.id))) {
    return true;
  }
  if (!rawDate && eventText && eventText === eventText.toUpperCase() && /[A-Z]{2,}/.test(eventText)) {
    return true;
  }
  return false;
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

  let eventColId = Number(config.event_column_id);
  if (!eventColId) {
    const fallbackCol =
      sheetData.columns?.find((c) => c.title?.trim().toLowerCase() === 'event name') ||
      sheetData.columns?.find((c) => c.primary);
    eventColId = fallbackCol?.id;
  }

  const dateColId = Number(config.start_date_column_id);
  const thresholdDays = Number(config.days_threshold) || 60;
  const timeZone = config.timezone || 'UTC';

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

  const incomingParentId = incomingRow.parentId ? Number(incomingRow.parentId) : null;

  // 2. Find the "Backlog" row (either child of INCOMING REQUESTS, or sibling below INCOMING REQUESTS)
  let backlogRow = rows.find(
    (r) =>
      Number(r.parentId) === Number(incomingRow.id) &&
      getCellText(r, eventColId).toUpperCase() === 'BACKLOG'
  );

  const isNestedLayout = Boolean(backlogRow);

  if (!backlogRow) {
    backlogRow = rows.find(
      (r) =>
        r.rowNumber > incomingRow.rowNumber &&
        (r.parentId ? Number(r.parentId) : null) === incomingParentId &&
        getCellText(r, eventColId).toUpperCase() === 'BACKLOG'
    );
  }

  if (!backlogRow) {
    return {
      movedAbove: 0,
      movedToBacklog: 0,
      promotedFromBacklog: 0,
      skippedReason: '"Backlog" row not found under "INCOMING REQUESTS"',
      version: sheetData.version,
    };
  }

  const parentIdsWithChildren = new Set();
  for (const r of rows) {
    if (r.parentId) parentIdsWithChildren.add(Number(r.parentId));
  }

  const sectionParentId = isNestedLayout ? Number(incomingRow.id) : incomingParentId;

  // 3. Collect the rows belonging to the INCOMING REQUESTS section + BACKLOG
  const candidateRows = [];
  for (const r of rows) {
    if (Number(r.id) === Number(incomingRow.id) || Number(r.id) === Number(backlogRow.id)) {
      continue;
    }

    const rParentId = r.parentId ? Number(r.parentId) : null;
    const isInsideBacklog = rParentId === Number(backlogRow.id);

    if (isNestedLayout) {
      if (rParentId === sectionParentId || isInsideBacklog) {
        candidateRows.push({ row: r, inBacklog: isInsideBacklog });
      }
      continue;
    }

    // Sibling / Banner layout (e.g. INCOMING REQUESTS -> BACKLOG at same parent level)
    if (r.rowNumber <= incomingRow.rowNumber) {
      continue;
    }

    if (isInsideBacklog) {
      candidateRows.push({ row: r, inBacklog: true });
      continue;
    }

    if (rParentId === sectionParentId) {
      if (r.rowNumber > backlogRow.rowNumber) {
        const eventText = getCellText(r, eventColId);
        const rawDate = getCellValue(r, dateColId);
        if (isLikelyNewSectionHeader(r, eventText, rawDate, parentIdsWithChildren)) {
          break;
        }
      }
      candidateRows.push({ row: r, inBacklog: false });
    }
  }

  const todayMs = getTodayUTC(timeZone);
  const MS_PER_DAY = 24 * 60 * 60 * 1000;

  const moveAboveBacklog = [];
  const moveIntoBacklog = [];
  let promotedFromBacklogCount = 0;

  for (const { row: r, inBacklog } of candidateRows) {
    const rawDate = getCellValue(r, dateColId);
    const rowDateMs = parseDateUTC(typeof rawDate === 'string' ? rawDate : String(rawDate || ''));
    if (rowDateMs === null) {
      continue;
    }

    const diffDays = Math.round((rowDateMs - todayMs) / MS_PER_DAY);
    const isWithinWindow = diffDays <= thresholdDays;
    const eventLabel = getCellText(r, eventColId) || `Row ${r.rowNumber}`;

    if (!inBacklog) {
      if (isWithinWindow) {
        if (r.rowNumber > backlogRow.rowNumber) {
          console.log(
            `  ⬆️ [Incoming Requests] Moving "${eventLabel}" (${diffDays}d <= ${thresholdDays}d) above Backlog`
          );
          moveAboveBacklog.push({
            id: r.id,
            siblingId: backlogRow.id,
            above: true,
          });
        }
      } else {
        console.log(
          `  📥 [Incoming Requests] Moving "${eventLabel}" (${diffDays}d > ${thresholdDays}d) into Backlog`
        );
        moveIntoBacklog.push({
          id: r.id,
          parentId: backlogRow.id,
          toBottom: true,
        });
      }
    } else if (isWithinWindow) {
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

  let latestVersion = sheetData.version;
  let movedAboveCount = 0;
  let movedToBacklogCount = 0;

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

module.exports = { organizeIncomingRequests, getTodayDateString };
