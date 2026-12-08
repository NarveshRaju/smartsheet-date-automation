const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/auth');

router.use(authMiddleware);

// List all sheets the user has access to
router.get('/', async (req, res) => {
  try {
    const response = await fetch(
      'https://api.smartsheet.com/2.0/sheets?includeAll=true',
      { headers: { Authorization: `Bearer ${req.smartsheetToken}` } }
    );

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      return res
        .status(response.status)
        .json({ error: 'Failed to fetch sheets', details: err });
    }

    const data = await response.json();
    const sheets = data.data.map((s) => ({
      id: s.id.toString(),
      name: s.name,
      modifiedAt: s.modifiedAt,
      accessLevel: s.accessLevel,
    }));

    res.json({ sheets });
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Failed to fetch sheets', details: err.message });
  }
});

// Get columns for a specific sheet
router.get('/:sheetId/columns', async (req, res) => {
  try {
    const { sheetId } = req.params;
    const response = await fetch(
      `https://api.smartsheet.com/2.0/sheets/${sheetId}?include=columns`,
      { headers: { Authorization: `Bearer ${req.smartsheetToken}` } }
    );

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      return res
        .status(response.status)
        .json({ error: 'Failed to fetch columns', details: err });
    }

    const data = await response.json();

    // Date-type columns for auto-sort
    const dateColumns = data.columns
      .filter((c) =>
        ['DATE', 'DATETIME', 'ABSTRACT_DATETIME'].includes(c.type)
      )
      .map((c) => ({ id: c.id.toString(), title: c.title, type: c.type }));

    // All columns (for reference)
    const allColumns = data.columns.map((c) => ({
      id: c.id.toString(),
      title: c.title,
      type: c.type,
      primary: Boolean(c.primary),
    }));

    res.json({ dateColumns, allColumns, sheetName: data.name });
  } catch (err) {
    res
      .status(500)
      .json({ error: 'Failed to fetch columns', details: err.message });
  }
});

module.exports = router;

