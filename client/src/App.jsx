import { Routes, Route, Navigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Setup from './pages/Setup';
import Navbar from './components/Navbar';
import { isAuthenticated, clearToken, setToken } from './api';

export default function App() {
  const [authed, setAuthed] = useState(isAuthenticated());
  const [user, setUser] = useState(null);
  const [toast, setToast] = useState(null);
  const [serverMode, setServerMode] = useState(null);

  useEffect(() => {
    // Check for OAuth redirect token or error in query params
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('token');
    const errorFromUrl = params.get('error');

    if (errorFromUrl) {
      showToast(decodeURIComponent(errorFromUrl), 'error');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (tokenFromUrl) {
      setToken(tokenFromUrl);
      api.validateToken(tokenFromUrl)
        .then((data) => {
          handleLogin(data.user);
          showToast(`Welcome, ${data.user.name || data.user.email}!`);
        })
        .catch((err) => {
          clearToken();
          showToast(err.message || 'Token validation failed', 'error');
        })
        .finally(() => {
          window.history.replaceState({}, document.title, window.location.pathname);
        });
    }

    // Fetch server mode on mount
    fetch('/api/health')
      .then(r => r.json())
      .then(d => setServerMode(d.mode))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(null), 4000);
      return () => clearTimeout(t);
    }
  }, [toast]);

  const handleLogin = (userData) => {
    setAuthed(true);
    setUser(userData);
  };

  const handleLogout = () => {
    clearToken();
    setAuthed(false);
    setUser(null);
  };

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
  };

  if (!authed) {
    return <Login onLogin={handleLogin} showToast={showToast} toast={toast} />;
  }

  return (
    <div className="app">
      <Navbar user={user} onLogout={handleLogout} mode={serverMode} />
      <main className="main-content">
        <Routes>
          <Route
            path="/"
            element={<Dashboard showToast={showToast} />}
          />
          <Route
            path="/setup"
            element={<Setup showToast={showToast} />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {toast && (
        <div className={`toast toast-${toast.type}`}>
          <span>{toast.message}</span>
          <button className="toast-close" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}

