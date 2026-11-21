import { useState, useEffect } from 'react';
import { ArrowUpDown, Key, LogIn, ShieldCheck, ChevronDown, ChevronUp, ExternalLink } from 'lucide-react';
import { api, setToken } from '../api';

export default function Login({ onLogin, showToast, toast }) {
  const [token, setTokenVal] = useState('');
  const [loadingManual, setLoadingManual] = useState(false);
  const [loadingOAuth, setLoadingOAuth] = useState(false);
  const [loadingEnv, setLoadingEnv] = useState(false);
  const [error, setError] = useState('');
  const [authConfig, setAuthConfig] = useState({ oauthEnabled: false, envTokenAvailable: false });
  const [showManual, setShowManual] = useState(false);

  useEffect(() => {
    // Check which auth options are available on the backend
    api.getAuthConfig()
      .then((cfg) => {
        setAuthConfig(cfg);
        // If neither OAuth nor env token is set, default to showing manual token form
        if (!cfg.oauthEnabled && !cfg.envTokenAvailable) {
          setShowManual(true);
        }
      })
      .catch(() => {
        setShowManual(true);
      });
  }, []);

  // 1. Smartsheet OAuth Sign-in
  const handleOAuthLogin = async () => {
    setLoadingOAuth(true);
    setError('');
    try {
      const data = await api.getOAuthUrl();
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

  // 2. System Environment Token Sign-in
  const handleEnvLogin = async () => {
    setLoadingEnv(true);
    setError('');
    try {
      const data = await api.loginWithEnvToken();
      setToken(data.token);
      onLogin(data.user);
      showToast(`Welcome, ${data.user.name || data.user.email}! (System Account)`);
    } catch (err) {
      setError(err.message || 'Failed to authenticate with system token');
    } finally {
      setLoadingEnv(false);
    }
  };

  // 3. Manual Token Submission
  const handleManualSubmit = async (e) => {
    e.preventDefault();
    if (!token.trim()) return;

    setLoadingManual(true);
    setError('');

    try {
      const data = await api.validateToken(token.trim());
      setToken(token.trim());
      onLogin(data.user);
      showToast(`Welcome, ${data.user.name || data.user.email}!`);
    } catch (err) {
      setError(err.message || 'Invalid API token');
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
          Connect your Smartsheet account to auto-sort rows by date
        </p>

        <div className="card">
          <div className="card-body">
            {error && <div className="error-box mb-4">{error}</div>}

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
                  {loadingOAuth ? 'Redirecting to Smartsheet…' : 'Sign in with Smartsheet Account'}
                </button>
                <p className="form-hint" style={{ textAlign: 'center', marginTop: 8 }}>
                  Authenticates securely via Smartsheet OAuth 2.0
                </p>
              </div>
            )}

            {/* System / Environment Account Button */}
            {authConfig.envTokenAvailable && (
              <div style={{ marginBottom: 16 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleEnvLogin}
                  disabled={loadingEnv}
                  style={{
                    width: '100%',
                    justifyContent: 'center',
                    padding: '11px 20px',
                  }}
                >
                  {loadingEnv ? (
                    <span className="spinner spinner-sm" />
                  ) : (
                    <ShieldCheck size={18} style={{ color: 'var(--primary)' }} />
                  )}
                  {loadingEnv ? 'Authenticating…' : 'Continue with Organization Account'}
                </button>
              </div>
            )}

            {/* Collapsible Manual Token Form */}
            {(authConfig.oauthEnabled || authConfig.envTokenAvailable) && (
              <div style={{ textAlign: 'center', margin: '16px 0 12px' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowManual(!showManual)}
                  style={{ color: 'var(--gray-500)', fontSize: 13 }}
                >
                  {showManual ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {showManual ? 'Hide manual token form' : 'Or enter an API Access Token manually'}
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
                  {loadingManual ? 'Validating…' : 'Connect with API Token'}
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
