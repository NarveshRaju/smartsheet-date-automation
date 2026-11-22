import { useState, useEffect } from 'react';
import { ArrowUpDown, Key, LogIn, ExternalLink, ShieldCheck, AlertCircle } from 'lucide-react';
import { api, setToken, setUser } from '../api';

export default function Login({ onLogin, showToast, toast }) {
  const [token, setTokenVal] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [loadingManual, setLoadingManual] = useState(false);
  const [loadingOAuth, setLoadingOAuth] = useState(false);
  const [error, setError] = useState('');
  const [authConfig, setAuthConfig] = useState({ oauthEnabled: false, requireAccessCode: false });
  const [showManual, setShowManual] = useState(false);

  useEffect(() => {
    api.getAuthConfig()
      .then((cfg) => {
        setAuthConfig(cfg);
      })
      .catch(() => {
        // Fallback default
      });
  }, []);

  // 1. Smartsheet OAuth Sign-in: Redirects user directly to Smartsheet's login page
  const handleOAuthLogin = async () => {
    setLoadingOAuth(true);
    setError('');
    try {
      // If no access code is required, direct redirect is cleanest
      if (!authConfig.requireAccessCode) {
        window.location.href = '/api/auth/smartsheet';
        return;
      }

      if (authConfig.requireAccessCode && !accessCode.trim()) {
        setError('Please enter the team access code first.');
        setLoadingOAuth(false);
        return;
      }

      const data = await api.getOAuthUrl(accessCode.trim());
      if (data.url) {
        window.location.href = data.url;
      } else {
        throw new Error('OAuth authorization URL could not be generated.');
      }
    } catch (err) {
      setError(err.message || 'Failed to start Smartsheet login');
      setLoadingOAuth(false);
    }
  };

  // 2. Personal Token Submission (Optional fallback)
  const handleManualSubmit = async (e) => {
    e.preventDefault();
    if (!token.trim()) return;

    setLoadingManual(true);
    setError('');

    try {
      const data = await api.validateToken(token.trim(), accessCode.trim());
      setToken(token.trim());
      setUser(data.user);
      onLogin(data.user);
      showToast(`Welcome, ${data.user.name || data.user.email}!`);
    } catch (err) {
      setError(err.message || 'Invalid API token or unauthorized');
    } finally {
      setLoadingManual(false);
    }
  };

  return (
    <div className="login-wrapper">
      <div className="login-card">
        <div className="login-logo">
          <ArrowUpDown size={44} />
        </div>
        <h1>Smartsheet Auto-Sort</h1>
        <p className="login-subtitle">
          Sign in with your Smartsheet account to access and auto-sort your sheets
        </p>

        <div className="card">
          <div className="card-body">
            {error && <div className="error-box mb-4">{error}</div>}

            {/* Smartsheet OAuth Hero Button */}
            <div style={{ marginBottom: 12 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleOAuthLogin}
                disabled={loadingOAuth}
                style={{
                  width: '100%',
                  justifyContent: 'center',
                  padding: '14px 20px',
                  fontSize: 16,
                  fontWeight: 600,
                  backgroundColor: '#0066cc',
                  borderRadius: 8,
                }}
              >
                {loadingOAuth ? (
                  <span className="spinner spinner-sm" />
                ) : (
                  <ExternalLink size={20} />
                )}
                {loadingOAuth ? 'Connecting to Smartsheet…' : 'Sign in with Smartsheet'}
              </button>
            </div>

            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              color: 'var(--gray-500)',
              justifyContent: 'center',
              marginTop: 12,
              marginBottom: 16,
            }}>
              <ShieldCheck size={16} color="#10b981" />
              <span>Each user only sees sheets they are authorized for</span>
            </div>

            {/* Warning if OAuth credentials are not set on server */}
            {!authConfig.oauthEnabled && (
              <div style={{
                background: '#fffbeb',
                border: '1px solid #fde68a',
                padding: '12px 14px',
                borderRadius: 8,
                fontSize: 12,
                color: '#92400e',
                marginTop: 12,
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
              }}>
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Smartsheet Developer App not linked yet.</strong>
                  <br />
                  To enable one-click OAuth login, add <code>SMARTSHEET_CLIENT_ID</code> and <code>SMARTSHEET_CLIENT_SECRET</code> to your Render environment variables.
                </div>
              </div>
            )}

            {/* Manual token fallback */}
            <div style={{ textAlign: 'center', margin: '20px 0 8px' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowManual(!showManual)}
                style={{ color: 'var(--gray-500)', fontSize: 13 }}
              >
                {showManual ? 'Hide manual token form' : 'Or use a personal API token instead'}
              </button>
            </div>

            {showManual && (
              <form onSubmit={handleManualSubmit} style={{ marginTop: 8 }}>
                <div className="form-group">
                  <label className="form-label" htmlFor="token">
                    <Key size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                    Personal API Access Token
                  </label>
                  <input
                    id="token"
                    type="password"
                    className="form-input"
                    placeholder="Enter Smartsheet API token"
                    value={token}
                    onChange={(e) => setTokenVal(e.target.value)}
                  />
                  <p className="token-help">
                    Smartsheet → <strong>Account</strong> → <strong>Personal Settings</strong> → <strong>API Access</strong>.
                  </p>
                </div>

                <button
                  type="submit"
                  className="btn btn-secondary"
                  disabled={loadingManual || !token.trim()}
                  style={{ width: '100%', justifyContent: 'center' }}
                >
                  {loadingManual ? (
                    <span className="spinner spinner-sm" />
                  ) : (
                    <LogIn size={16} />
                  )}
                  {loadingManual ? 'Validating…' : 'Sign in with Token'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      {toast && (
        <div className={`toast toast-${toast.type}`}>
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
