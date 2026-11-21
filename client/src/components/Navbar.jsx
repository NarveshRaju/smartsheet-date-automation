import { Link } from 'react-router-dom';
import { ArrowUpDown, LogOut, Wifi, RefreshCw } from 'lucide-react';

export default function Navbar({ user, onLogout, mode }) {
  return (
    <nav className="navbar">
      <Link to="/" className="navbar-brand">
        <ArrowUpDown size={22} />
        Smartsheet Auto-Sort
      </Link>
      <div className="navbar-right">
        {mode && (
          <span className={`badge ${mode === 'webhook' ? 'badge-success' : 'badge-polling'}`}>
            {mode === 'webhook' ? <Wifi size={12} /> : <RefreshCw size={12} />}
            {mode === 'webhook' ? 'Real-time' : 'Polling'}
          </span>
        )}
        {user && <span className="navbar-user">{user.name || user.email}</span>}
        <button className="btn btn-ghost btn-sm" onClick={onLogout}>
          <LogOut size={16} />
          Logout
        </button>
      </div>
    </nav>
  );
}
