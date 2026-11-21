function normalizeDirection(dir) {
  if (!dir) return 'ASCENDING';
  const upper = String(dir).trim().toUpperCase();
  if (upper === 'DESC' || upper === 'DESCENDING') return 'DESCENDING';
  return 'ASCENDING';
}

module.exports = { normalizeDirection };

