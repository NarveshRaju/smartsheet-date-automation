# 🚀 Deploying Smartsheet Auto-Sort to Render

This guide walks you through deploying your Smartsheet Auto-Sort application to **Render** so it runs **24/7 without interruption**, and configuring **Smartsheet Account Login (OAuth 2.0)**.

---

## ⚡ Key Features for Render

- **24/7 Uninterrupted Operation**: Render free tier instances normally spin down after 15 minutes of inactivity. Our server includes an automatic **Keep-Alive self-pinger** that pings itself every 12 minutes, keeping your background sorter alive around the clock.
- **Smartsheet Account Login (OAuth 2.0)**: Users visiting the website see a **"Sign in with Smartsheet"** button. They authenticate with their own Smartsheet credentials.
- **Per-User Privacy & Security**: Each user can ONLY access, view, and sort sheets that their own Smartsheet account is authorized for. User automations are strictly isolated.
- **Single-Service Architecture**: The Express server serves both the backend API, the background poller, and the built React frontend on a single URL.

---

## Step 1: Set Up Smartsheet OAuth 2.0 (5 minutes)

To allow users to log in with their Smartsheet account:

1. Log into your Smartsheet account at [app.smartsheet.com](https://app.smartsheet.com).
2. Click **Account** (bottom-left avatar) → **Developer Tools**.
3. Click **Create New App**.
4. Fill in the form:
   - **App Name**: `Smartsheet Auto-Sort`
   - **App Description**: `Automatically sort sheets chronologically by date`
   - **App URL**: `https://your-service-name.onrender.com` *(you can fill this with a temporary URL and update it after creating the Render service)*
   - **App Redirect URL**: `https://your-service-name.onrender.com/api/auth/oauth/callback`
5. Click **Save**.
6. Smartsheet will display your:
   - **Client ID** (e.g. `2y8k9...`)
   - **App Secret** (e.g. `9f8a7...`)
   *(Copy both of these; you'll paste them into Render in Step 3).*

---

## Step 2: Push Your Code to GitHub / GitLab

Make sure your repository has the latest code pushed:

```bash
git add .
git commit -m "Add Render deployment config and Smartsheet OAuth"
git push origin main
```

---

## Step 3: Create a Web Service on Render

1. Log into your [Render Dashboard](https://dashboard.render.com).
2. Click **New +** → **Web Service**.
3. Connect your Git repository (`smartsheet-date-auto`).
4. Configure the settings:
   - **Name**: `smartsheet-auto-sort` *(or any name you choose)*
   - **Region**: Choose the region closest to you (e.g. `Oregon (US West)` or `Frankfurt`)
   - **Branch**: `main`
   - **Runtime**: `Node`
   - **Build Command**: `npm run build`
   - **Start Command**: `npm run start`
   - **Plan**: `Free`
5. Scroll down to **Environment Variables** and add:

| Key | Value | Description |
|---|---|---|
| `NODE_ENV` | `production` | Enables production mode |
| `PORT` | `10000` | Render default port |
| `POLL_INTERVAL_SECONDS` | `5` | Checks for saves every 5 seconds |
| `SMARTSHEET_CLIENT_ID` | *(From Step 1)* | Smartsheet OAuth Client ID |
| `SMARTSHEET_CLIENT_SECRET` | *(From Step 1)* | Smartsheet OAuth App Secret |
| `SMARTSHEET_REDIRECT_URI` | `https://<your-service>.onrender.com/api/auth/oauth/callback` | OAuth redirect endpoint |
| `APP_ACCESS_CODE` | *(Optional)* | Team secret passphrase to gate website access |

6. Click **Create Web Service**.

---

## Step 4: Finalize the Redirect URL in Smartsheet

Once Render deploys, note your service URL (e.g., `https://smartsheet-auto-sort.onrender.com`):

1. Go back to Smartsheet → **Account** → **Developer Tools**.
2. Edit your app.
3. Make sure **App Redirect URL** matches your Render domain:
   ```
   https://smartsheet-auto-sort.onrender.com/api/auth/oauth/callback
   ```
4. Save the changes.

---

## Step 5: Test the Deployment

1. Visit your Render URL: `https://smartsheet-auto-sort.onrender.com`.
2. Click **"Sign in with Smartsheet Account"**.
3. Smartsheet will prompt you to authorize permissions (`READ_SHEETS`, `WRITE_SHEETS`, `ADMIN_WEBHOOKS`).
4. After clicking **Allow**, you will automatically be redirected to your dashboard!
5. Select your sheet, choose your Date column, and enable auto-sort.

---

## How It Runs Without Interruption

- **Render Sleep Prevention**: Render automatically provides `RENDER_EXTERNAL_URL` in the environment. Our server detects this and pings `/api/health` every 12 minutes. Render sees ongoing activity and never puts the service to sleep.
- **Smart Incremental Polling (`ifVersionAfter`)**: Every 5 seconds, the server sends a lightweight check to Smartsheet. When you save an edit, it immediately detects the new version and rearranges rows into their proper sections (including Year → Month → Sunday Level 3 hierarchy).

