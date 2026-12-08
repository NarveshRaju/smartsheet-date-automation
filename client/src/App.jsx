import { Routes, Route, Navigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Setup from './pages/Setup';
import IncomingRequests from './pages/IncomingRequests';
import IncomingRequestsSetup from './pages/IncomingRequestsSetup';
import Navbar from './components/Navbar';
import { isAuthenticated, clearToken, setToken, getUser, setUser, api } from './api';

export default function App() {
  const [authed, setAuthed] = useState(isAuthenticated());
  const [user, setUserState] = useState(getUser());
  const [toast, setToast] = useState(null);
  const [serverMode, setServerMode] = useState(null);

  useEffect(() => {
    // Check for OAuth redirect token or error in query params
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('token');
    const errorFromUrl = params.get('error');
    const emailFromUrl = params.get('email');
    const nameFromUrl = params.get('name');
    const userIdFromUrl = params.get('userId');

    if (errorFromUrl) {
      showToast(decodeURIComponent(errorFromUrl), 'error');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (tokenFromUrl) {
      setToken(tokenFromUrl);
      const userData = {
        id: userIdFromUrl || null,
        email: emailFromUrl ? decodeURIComponent(emailFromUrl) : null,
        name: nameFromUrl ? decodeURIComponent(nameFromUrl) : null,
      };

      if (userData.email || userData.name) {
        setUser(userData);
        handleLogin(userData);
        showToast(`Welcome, ${userData.name || userData.email}!`);
        window.history.replaceState({}, document.title, window.location.pathname);
      } else {
        // Validate and get profile from /users/me
        api.validateToken(tokenFromUrl)
          .then((data) => {
            const fetchedUser = { ...data.user, id: userIdFromUrl };
            setUser(fetchedUser);
            handleLogin(fetchedUser);
            showToast(`Welcome, ${fetchedUser.name || fetchedUser.email}!`);
          })
          .catch((err) => {
            clearToken();
            showToast(err.message || 'Token validation failed', 'error');
          })
          .finally(() => {
            window.history.replaceState({}, document.title, window.location.pathname);
          });
      }
    } else if (isAuthenticated() && !user) {
      // Validate existing stored token on initial load if user info missing
      api.validateToken(getToken())
        .then((data) => {
          setUser(data.user);
          setUserState(data.user);
        })
        .catch(() => {
          clearToken();
          setAuthed(false);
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
    setUser(userData);
    setUserState(userData);
    setAuthed(true);
  };

  const handleLogout = () => {
    clearToken();
    setAuthed(false);
    setUserState(null);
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
          <Route
            path="/incoming-requests"
            element={<IncomingRequests showToast={showToast} />}
          />
          <Route
            path="/incoming-requests/setup"
            element={<IncomingRequestsSetup showToast={showToast} />}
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

