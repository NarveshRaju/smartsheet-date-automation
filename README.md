# Smartsheet Auto-Sort

Automatically sort your Smartsheet rows by a date column whenever a row is added or updated — in real time via webhooks.

## How It Works

1. **Connect** — Enter your Smartsheet API token
2. **Configure** — Pick a sheet and a date column to sort by
3. **Relax** — The app registers a webhook. Whenever a row changes, the sheet is auto-sorted

```
┌─────────┐       ┌────────────────┐       ┌────────────┐
│ Browser │──────▶│  Express API   │──────▶│ Smartsheet  │
│ (React) │       │  + Webhook     │◀──────│   API       │
└─────────┘       └────────────────┘       └────────────┘
                   webhook callback:
                   POST /sheets/{id}/sort
```

## Prerequisites

- **Node.js** 18+ (uses native `fetch`)
- **Smartsheet API Token** — Account → Personal Settings → API Access → Generate Token
- **Public URL** for webhooks (use [ngrok](https://ngrok.com) for development)

## Dual Mode Support

The application operates in one of two modes automatically:

1. **Local Polling Mode (Default - Zero Setup)**:
   - No ngrok, tunnel, or public URL needed.
   - The backend runs on `localhost` and periodically checks Smartsheet for row changes (default: every 30 seconds).
   - If any modification is detected, it automatically executes `POST /sheets/{id}/sort`.
   - Perfect for local development and private internal setups.

2. **Webhook Mode (Real-time)**:
   - When `PUBLIC_URL` is configured in `.env`, the server registers a Smartsheet webhook.
   - Any row add/edit triggers an instant callback to sort the sheet immediately.

## Quick Start (Local Run)

### 1. Configure `.env`
Leave `PUBLIC_URL` unset (or commented out) in `.env` to run purely locally:
```env
PORT=3001
POLL_INTERVAL_SECONDS=30
NODE_ENV=development
```

### 2. Start the Application
```bash
npm run dev
```

This starts:
- **Backend API & Poller**: `http://localhost:3001`
- **Frontend App**: `http://localhost:5173`

Open **http://localhost:5173** in your browser.
- **Backend** on `http://localhost:3001`
- **Frontend** on `http://localhost:5173` (proxies API to backend)

Open **http://localhost:5173** in your browser.

## Project Structure

```
smartsheet-date-auto/
├── package.json              # Root scripts (dev, build, start)
├── .env.example              # Environment config template
├── server/
│   ├── package.json
│   ├── index.js              # Express entry point
│   ├── db.js                 # SQLite setup (better-sqlite3)
│   ├── middleware/
│   │   └── auth.js           # Token auth middleware
│   └── routes/
│       ├── auth.js           # POST /api/auth/validate
│       ├── sheets.js         # GET /api/sheets, GET /api/sheets/:id/columns
│       ├── config.js         # CRUD for auto-sort configurations
│       └── webhook.js        # POST /api/webhook/callback (Smartsheet events)
└── client/
    ├── package.json
    ├── vite.config.js
    ├── index.html
    └── src/
        ├── main.jsx
        ├── App.jsx
        ├── App.css
        ├── api.js            # Fetch wrapper for backend
        ├── pages/
        │   ├── Login.jsx     # Token entry + validation
        │   ├── Dashboard.jsx # Active configs + activity log
        │   └── Setup.jsx     # 3-step wizard to add auto-sort
        └── components/
            ├── Navbar.jsx
            ├── ConfigCard.jsx
            └── ActivityLog.jsx
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/validate` | Validate a Smartsheet API token |
| GET | `/api/sheets` | List user's sheets |
| GET | `/api/sheets/:id/columns` | Get columns (filtered to date types) |
| GET | `/api/config` | List auto-sort configurations |
| POST | `/api/config` | Create config + register webhook + initial sort |
| PATCH | `/api/config/:id/toggle` | Pause / resume auto-sort |
| POST | `/api/config/:id/sort` | Trigger manual sort |
| DELETE | `/api/config/:id` | Remove config + deregister webhook |
| GET | `/api/config/logs` | Recent activity logs |
| POST | `/api/webhook/callback` | Smartsheet webhook receiver |

## Production Deployment

```bash
# Build the frontend
npm run build

# Start server (serves API + built frontend)
NODE_ENV=production PUBLIC_URL=https://your-domain.com node server/index.js
```

## Key Details

- **Debouncing**: The webhook handler debounces rapid changes (5-second window) to avoid excessive API calls
- **Rate limits**: Smartsheet allows 300 API calls/min per token
- **Sort API**: Uses `POST /sheets/{id}/sort` — a single call that re-sorts the entire sheet
- **Token storage**: Tokens are stored in SQLite for webhook processing. In production, encrypt at rest.

