const MONTH_NAMES = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'
];

/**
 * Automatically places rows into their respective hierarchy:
 * - Sundays -> Child of the respective Sunday Date Header (Level 3)
 * - Weekdays -> Child of the respective Month Header (Level 2)
 */
async function organizeHierarchicalRows(config, sheet) {
  try {
    let sheetData = sheet;
    if (!sheetData || !sheetData.rows) {
      const res = await fetch(`https://api.smartsheet.com/2.0/sheets/${config.sheet_id}`, {
        headers: { Authorization: `Bearer ${config.api_token}` },
      });
      if (!res.ok) return { moved: 0 };
      sheetData = await res.json();
    }

    const dateColId = Number(config.column_id);
    const primaryCol = sheetData.columns?.find((c) => c.primary);
    const primaryColId = primaryCol?.id;

    // 1. Identify Year rows: level 0 (no parent), primary column has 4-digit year
    const yearRowMap = new Map(); // "2026" -> rowId
    for (const r of sheetData.rows) {
      if (!r.parentId) {
        const primaryVal = String(r.cells?.find((c) => c.columnId === primaryColId)?.value || '').trim();
        if (/^\d{4}$/.test(primaryVal)) {
          yearRowMap.set(primaryVal, r.id);
        }
      }
    }

    // If there are no Year rows, this is a normal flat sheet (no-op)
    if (yearRowMap.size === 0) {
      return { moved: 0 };
    }

    // 2. Identify Month rows: parent is a Year row, primary column has month name
    // monthKey: `${yearRowId}_${monthName}` -> rowId
    const monthRowMap = new Map();
    for (const r of sheetData.rows) {
      if (r.parentId) {
        const primaryVal = String(r.cells?.find((c) => c.columnId === primaryColId)?.value || '').trim().toUpperCase();
        if (MONTH_NAMES.includes(primaryVal)) {
          monthRowMap.set(`${r.parentId}_${primaryVal}`, r.id);
        }
      }
    }

    if (monthRowMap.size === 0) {
      return { moved: 0 };
    }

    // 3. Identify Sunday header rows: starts with "Sunday," and has date
    const sundayHeaderMap = new Map(); // "YYYY-MM-DD" -> sundayHeaderRowId
    for (const r of sheetData.rows) {
      const primaryVal = String(r.cells?.find((c) => c.columnId === primaryColId)?.value || '').trim();
      if (primaryVal.startsWith('Sunday,')) {
        const dt = r.cells?.find((c) => c.columnId === dateColId)?.value;
        if (dt && typeof dt === 'string') {
          const cleanDate = dt.substring(0, 10);
          sundayHeaderMap.set(cleanDate, r.id);
        }
      }
    }

    // 4. Find rows with a Date that are NOT under the correct parent:
    // - Sunday events -> child of the Sunday Header (Level 3)
    // - Weekday events -> child of the Month Header (Level 2)
    const rowsToMove = [];
    for (const r of sheetData.rows) {
      const primaryVal = String(r.cells?.find((c) => c.columnId === primaryColId)?.value || '').trim();

      // Skip Year, Month, and Sunday headers themselves
      if (/^\d{4}$/.test(primaryVal)) continue;
      if (MONTH_NAMES.includes(primaryVal.toUpperCase())) continue;
      if (primaryVal.startsWith('Sunday,')) continue;

      const dateVal = r.cells?.find((c) => c.columnId === dateColId)?.value;
      if (!dateVal || typeof dateVal !== 'string') continue;

      const cleanDate = dateVal.substring(0, 10);
      const match = cleanDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!match) continue;

      const rowYear = match[1];
      const monthNum = parseInt(match[2], 10);
      if (monthNum < 1 || monthNum > 12) continue;
      const rowMonthName = MONTH_NAMES[monthNum - 1];

      const yearRowId = yearRowMap.get(rowYear);
      if (!yearRowId) continue;

      const monthRowId = monthRowMap.get(`${yearRowId}_${rowMonthName}`);
      if (!monthRowId) continue;

      // Target parent determination:
      // If Sunday header exists for this exact date -> Sunday header (Level 3)
      // Otherwise -> Month header (Level 2)
      let targetParentId = null;
      if (sundayHeaderMap.has(cleanDate)) {
        targetParentId = sundayHeaderMap.get(cleanDate);
      } else {
        targetParentId = monthRowId;
      }

      if (!targetParentId) continue;

      // Check if already under the correct target parent
      if (r.parentId !== targetParentId) {
        console.log(
          `  📍 Misplaced row: "${r.id}" (${cleanDate} - "${primaryVal}") -> Target Parent: ${targetParentId} (${sundayHeaderMap.has(cleanDate) ? 'Level 3 - Sunday' : 'Level 2 - Month'})`
        );
        rowsToMove.push({
          id: r.id,
          parentId: targetParentId,
          toBottom: true,
        });
      }
    }

    if (rowsToMove.length > 0) {
      // Smartsheet API requirement: all rows in a single batch must share the exact same location/parentId.
      // Group rows by target parentId:
      const movesByParent = new Map();
      for (const item of rowsToMove) {
        if (!movesByParent.has(item.parentId)) {
          movesByParent.set(item.parentId, []);
        }
        movesByParent.get(item.parentId).push(item);
      }

      let totalMoved = 0;
      for (const [parentId, group] of movesByParent.entries()) {
        const moveRes = await fetch(`https://api.smartsheet.com/2.0/sheets/${config.sheet_id}/rows`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${config.api_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(group),
        });

        if (!moveRes.ok) {
          console.error(`  ❌ Failed to relocate rows under parent ${parentId}:`, await moveRes.text());
        } else {
          totalMoved += group.length;
        }
      }

      console.log(`  ✅ Successfully relocated ${totalMoved} row(s) into their proper hierarchical levels`);
      return { moved: totalMoved };
    }

    return { moved: 0 };
  } catch (err) {
    console.error('  ❌ Error organizing hierarchical rows:', err.message);
    return { moved: 0 };
  }
}

module.exports = { organizeHierarchicalRows };
