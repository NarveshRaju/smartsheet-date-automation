require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');
const { initDB } = require('./db');
const { startPolling } = require('./poller');
const { startIncomingRequestsPolling } = require('./incomingRequestsPoller');

const authRoutes = require('./routes/auth');
const sheetsRoutes = require('./routes/sheets');
const configRoutes = require('./routes/config');
const webhookRoutes = require('./routes/webhook');
const incomingRequestsRoutes = require('./routes/incomingRequests');

const app = express();
const PORT = process.env.PORT || 3001;
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL;
const POLL_INTERVAL = parseInt(process.env.POLL_INTERVAL_SECONDS || '5', 10);
const USE_WEBHOOKS = Boolean(process.env.USE_WEBHOOKS === 'true' && PUBLIC_URL);

// Make mode available to routes
app.set('useWebhooks', USE_WEBHOOKS);

// Middleware
app.use(cors());
app.use(morgan('dev'));
app.use(express.json());

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/sheets', sheetsRoutes);
app.use('/api/config', configRoutes);
app.use('/api/webhook', webhookRoutes);
app.use('/api/incoming-requests', incomingRequestsRoutes);

// Health check / Keep-alive endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    mode: USE_WEBHOOKS ? 'webhook' : 'polling',
    pollInterval: USE_WEBHOOKS ? null : POLL_INTERVAL,
    publicUrl: PUBLIC_URL || null,
    oauthConfigured: Boolean(process.env.SMARTSHEET_CLIENT_ID && process.env.SMARTSHEET_CLIENT_SECRET),
    accessCodeRequired: Boolean(process.env.APP_ACCESS_CODE),
    timestamp: new Date().toISOString(),
  });
});

// Serve frontend in production
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '..', 'client', 'dist')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'client', 'dist', 'index.html'));
  });
}

// Keep-Alive Self-Pinger: prevents Render free tier from going to sleep after 15 minutes of inactivity
function startSelfPinger() {
  const targetUrl = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL;
  if (!targetUrl) return;

  const PING_INTERVAL_MS = 12 * 60 * 1000; // 12 minutes (Render idle timeout is 15 min)
  console.log(`  ⏰ Keep-alive self-pinger active — pinging ${targetUrl}/api/health every 12m`);

  setInterval(async () => {
    try {
      const res = await fetch(`${targetUrl}/api/health`);
      if (res.ok) {
        console.log(`  💓 Keep-alive ping successful (${new Date().toLocaleTimeString()})`);
      }
    } catch (err) {
      console.warn(`  ⚠️ Keep-alive ping notice:`, err.message);
    }
  }, PING_INTERVAL_MS);
}

// Initialize database then start server
initDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`\n  🚀 Server running on http://localhost:${PORT}`);

      if (USE_WEBHOOKS) {
        console.log(`  📡 Mode: WEBHOOK (real-time)`);
        console.log(`  📡 Callback URL: ${PUBLIC_URL}/api/webhook/callback`);
      } else {
        console.log(`  🔁 Mode: POLLING (every ${POLL_INTERVAL}s)`);
        startPolling(POLL_INTERVAL);
      }

      // Separate Incoming Requests (60-day Backlog triage) background watcher
      startIncomingRequestsPolling(POLL_INTERVAL);

      if (process.env.SMARTSHEET_CLIENT_ID) {
        console.log(`  🔐 Smartsheet OAuth: Configured`);
      }

      startSelfPinger();
      console.log('');
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
