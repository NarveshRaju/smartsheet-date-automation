function authMiddleware(req, res, next) {
  const token = req.headers['x-smartsheet-token'];
  if (!token) {
    return res.status(401).json({
      error: 'API token required. Send it in the x-smartsheet-token header.',
    });
  }
  req.smartsheetToken = token;
  next();
}

module.exports = authMiddleware;

