import { Link, useLocation } from 'react-router-dom';
import { ArrowUpDown, LogOut, Wifi, RefreshCw, User, Inbox } from 'lucide-react';

export default function Navbar({ user, onLogout, mode }) {
  const location = useLocation();
  const isIncoming = location.pathname.startsWith('/incoming-requests');

  return (
    <nav className="navbar">
      <div className="navbar-left">
        <Link to="/" className="navbar-brand">
          <ArrowUpDown size={22} />
          Smartsheet Automation
        </Link>
        <div className="navbar-links">
          <Link
            to="/"
            className={`navbar-tab ${!isIncoming ? 'active' : ''}`}
          >
            <ArrowUpDown size={15} />
            Auto-Sort
          </Link>
          <Link
            to="/incoming-requests"
            className={`navbar-tab ${isIncoming ? 'active' : ''}`}
          >
            <Inbox size={15} />
            Incoming Requests
          </Link>
        </div>
      </div>
      <div className="navbar-right">
        {mode && (
          <span className={`badge ${mode === 'webhook' ? 'badge-success' : 'badge-polling'}`}>
            {mode === 'webhook' ? <Wifi size={12} /> : <RefreshCw size={12} />}
            {mode === 'webhook' ? 'Real-time' : 'Polling'}
          </span>
        )}
        {user && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--gray-700)' }}>
            <User size={15} color="var(--primary)" />
            <span style={{ fontWeight: 600 }}>{user.name || user.email}</span>
            {user.name && user.email && (
              <span style={{ color: 'var(--gray-400)', fontSize: 12 }}>({user.email})</span>
            )}
          </div>
        )}
        <button className="btn btn-ghost btn-sm" onClick={onLogout} title="Sign out of Smartsheet">
          <LogOut size={16} />
          Sign Out
        </button>
      </div>
    </nav>
  );
}
