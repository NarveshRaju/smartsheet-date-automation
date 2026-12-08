import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Inbox,
  Activity,
  Calendar,
  Clock,
  Pause,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import ActivityLog from '../components/ActivityLog';

function IncomingRequestCard({ config, onToggle, onRun, onDelete }) {
  const [running, setRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleRun = async () => {
    setRunning(true);
    try {
      await onRun(config.id);
    } finally {
      setRunning(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    setDeleting(true);
    await onDelete(config.id);
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return 'Never';
    const d = new Date(dateStr + (dateStr.endsWith('Z') ? '' : 'Z'));
    return d.toLocaleString();
  };

  return (
    <div className="card config-card">
      <div className="config-card-header">
        <div>
          <div className="config-card-title">{config.sheet_name || 'Unnamed Sheet'}</div>
          <div className="config-card-subtitle">
            Event: {config.event_column_name} · Start Date: {config.start_date_column_name}
          </div>
        </div>
        <span className={`badge ${config.enabled ? 'badge-success' : 'badge-disabled'}`}>
          <span className="badge-dot" />
          {config.enabled ? 'Active' : 'Paused'}
        </span>
      </div>

      <div className="config-card-body">
        <div className="config-meta">
          <div className="config-meta-item">
            <Inbox />
            Window: Next {config.days_threshold || 60} days
          </div>
          <div className="config-meta-item">
            <Clock />
            Last checked: {formatDate(config.last_run_at)}
          </div>
          <div className="config-meta-item">
            <Calendar />
            Created: {formatDate(config.created_at)}
          </div>
        </div>
      </div>

      <div className="config-card-actions">
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => onToggle(config.id)}
          title={config.enabled ? 'Pause watcher' : 'Resume watcher'}
        >
          {config.enabled ? <Pause size={14} /> : <Play size={14} />}
          {config.enabled ? 'Pause' : 'Resume'}
        </button>
        <button
          className="btn btn-secondary btn-sm"
          onClick={handleRun}
          disabled={running}
          title="Check and organize INCOMING REQUESTS now"
        >
          {running ? <span className="spinner spinner-sm" /> : <RefreshCw size={14} />}
          Run Now
        </button>
        <button
          className={`btn btn-sm ${confirmDelete ? 'btn-danger' : 'btn-ghost'}`}
          onClick={handleDelete}
          disabled={deleting}
          title="Remove rule"
          style={{ marginLeft: 'auto' }}
        >
          {deleting ? <span className="spinner spinner-sm" /> : <Trash2 size={14} />}
          {confirmDelete ? 'Confirm?' : 'Remove'}
        </button>
      </div>
    </div>
  );
}

export default function IncomingRequests({ showToast }) {
  const [configs, setConfigs] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchData = async () => {
    try {
      const [configData, logData] = await Promise.all([
        api.getIncomingRequestConfigs(),
        api.getIncomingRequestLogs(),
      ]);
      setConfigs(configData.configs);
      setLogs(logData.logs);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 30000);
    return () => clearInterval(interval);
  }, []);

  const handleToggle = async (id) => {
    try {
      const data = await api.toggleIncomingRequestConfig(id);
      setConfigs((prev) =>
        prev.map((c) => (c.id === id ? { ...c, enabled: data.enabled ? 1 : 0 } : c))
      );
      showToast(data.enabled ? 'Incoming Requests watcher resumed' : 'Incoming Requests watcher paused');
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleRun = async (id) => {
    try {
      const res = await api.runIncomingRequestTriage(id);
      if (res.skippedReason) {
        showToast(res.skippedReason, 'error');
      } else {
        const total = (res.movedAbove || 0) + (res.movedToBacklog || 0);
        showToast(
          total > 0
            ? `Organized ${total} row(s) in INCOMING REQUESTS`
            : 'Checked — all rows are already in the right position'
        );
      }
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleDelete = async (id) => {
    try {
      await api.deleteIncomingRequestConfig(id);
      setConfigs((prev) => prev.filter((c) => c.id !== id));
      showToast('Incoming Requests rule removed');
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 60 }}>
        <span className="spinner" />
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Incoming Requests (60-Day Triage)</h1>
          <p>
            Automatically places incoming rows within 60 days above <strong>Backlog</strong>, and indents rows beyond 60 days inside <strong>Backlog</strong>
          </p>
        </div>
        <Link to="/incoming-requests/setup" className="btn btn-primary">
          <Plus size={16} />
          Add Rule
        </Link>
      </div>

      {configs.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <Inbox size={48} />
            <h3>No Incoming Requests rules yet</h3>
            <p>
              Automatically route rows under <strong>INCOMING REQUESTS</strong> above or inside{' '}
              <strong>Backlog</strong> based on whether their Start Date is within the next 60 days.
            </p>
            <Link to="/incoming-requests/setup" className="btn btn-primary">
              <Plus size={16} />
              Set Up Incoming Requests
            </Link>
          </div>
        </div>
      ) : (
        <div className="configs-grid">
          {configs.map((config) => (
            <IncomingRequestCard
              key={config.id}
              config={config}
              onToggle={handleToggle}
              onRun={handleRun}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      <div className="activity-section">
        <h2>
          <Activity size={20} />
          Incoming Requests Activity
        </h2>
        <ActivityLog logs={logs} />
      </div>
    </div>
  );
}
