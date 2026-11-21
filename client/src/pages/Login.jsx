import { useState, useEffect } from 'react';
import { ArrowUpDown, Key, LogIn, ExternalLink, Lock } from 'lucide-react';
import { api, setToken } from '../api';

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
        if (!cfg.oauthEnabled) {
          setShowManual(true);
        }
      })
      .catch(() => {
        setShowManual(true);
      });
  }, []);

  // 1. Smartsheet OAuth Sign-in: User authenticates with their own Smartsheet account
  const handleOAuthLogin = async () => {
    if (authConfig.requireAccessCode && !accessCode.trim()) {
      setError('Please enter the team access code first.');
      return;
    }

    setLoadingOAuth(true);
    setError('');
    try {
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

  // 2. Personal Token Submission
  const handleManualSubmit = async (e) => {
    e.preventDefault();
    if (!token.trim()) return;

    if (authConfig.requireAccessCode && !accessCode.trim()) {
      setError('Please enter the team access code first.');
      return;
    }

    setLoadingManual(true);
    setError('');

    try {
      const data = await api.validateToken(token.trim(), accessCode.trim());
      setToken(token.trim());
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
          <ArrowUpDown size={40} />
        </div>
        <h1>Smartsheet Auto-Sort</h1>
        <p className="login-subtitle">
          Sign in with your Smartsheet account to manage sheet automations
        </p>

        <div className="card">
          <div className="card-body">
            {error && <div className="error-box mb-4">{error}</div>}

            {/* Optional Team Access Code Input */}
            {authConfig.requireAccessCode && (
              <div className="form-group mb-4">
                <label className="form-label" htmlFor="accessCode">
                  <Lock size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
                  Team Access Code
                </label>
                <input
                  id="accessCode"
                  type="password"
                  className="form-input"
                  placeholder="Enter team access passphrase"
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                />
              </div>
            )}

            {/* Smartsheet OAuth Button */}
            {authConfig.oauthEnabled && (
              <div style={{ marginBottom: 16 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleOAuthLogin}
                  disabled={loadingOAuth}
                  style={{
                    width: '100%',
                    justifyContent: 'center',
                    padding: '12px 20px',
                    fontSize: 15,
                    fontWeight: 600,
                    backgroundColor: '#0066cc',
                  }}
                >
                  {loadingOAuth ? (
                    <span className="spinner spinner-sm" />
                  ) : (
                    <ExternalLink size={18} />
                  )}
                  {loadingOAuth ? 'Connecting to Smartsheet…' : 'Sign in with Smartsheet Account'}
                </button>
                <p className="form-hint" style={{ textAlign: 'center', marginTop: 8 }}>
                  You will be prompted to log in securely with your own Smartsheet credentials.
                </p>
              </div>
            )}

            {/* Toggle for Personal API Token */}
            {authConfig.oauthEnabled && (
              <div style={{ textAlign: 'center', margin: '20px 0 12px' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowManual(!showManual)}
                  style={{ color: 'var(--gray-500)', fontSize: 13 }}
                >
                  {showManual ? 'Hide manual token form' : 'Or sign in using a personal API access token'}
                </button>
              </div>
            )}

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
                    placeholder="Enter your Smartsheet API token"
                    value={token}
                    onChange={(e) => setTokenVal(e.target.value)}
                    autoFocus={!authConfig.oauthEnabled}
                  />
                  <p className="token-help">
                    Generated in Smartsheet → <strong>Account</strong> →{' '}
                    <strong>Personal Settings</strong> → <strong>API Access</strong>.
                  </p>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary"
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
