import {
  ArrowUpDown,
  Calendar,
  Clock,
  Pause,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';

export default function ConfigCard({ config, onToggle, onSort, onDelete }) {
  const [sorting, setSorting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSort = async () => {
    setSorting(true);
    try {
      await onSort(config.id);
    } finally {
      setSorting(false);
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
            Sort by: {config.column_name || 'Unknown Column'}
          </div>
        </div>
        <span
          className={`badge ${config.enabled ? 'badge-success' : 'badge-disabled'}`}
        >
          <span className="badge-dot" />
          {config.enabled ? 'Active' : 'Paused'}
        </span>
      </div>

      <div className="config-card-body">
        <div className="config-meta">
          <div className="config-meta-item">
            <ArrowUpDown />
            {config.direction?.startsWith('ASC') ? 'Ascending' : 'Descending'}
          </div>
          <div className="config-meta-item">
            <Clock />
            Last sorted: {formatDate(config.last_sorted_at)}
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
          title={config.enabled ? 'Pause auto-sort' : 'Resume auto-sort'}
        >
          {config.enabled ? <Pause size={14} /> : <Play size={14} />}
          {config.enabled ? 'Pause' : 'Resume'}
        </button>
        <button
          className="btn btn-secondary btn-sm"
          onClick={handleSort}
          disabled={sorting}
          title="Sort now"
        >
          {sorting ? (
            <span className="spinner spinner-sm" />
          ) : (
            <RefreshCw size={14} />
          )}
          Sort Now
        </button>
        <button
          className={`btn btn-sm ${confirmDelete ? 'btn-danger' : 'btn-ghost'}`}
          onClick={handleDelete}
          disabled={deleting}
          title="Remove auto-sort"
          style={{ marginLeft: 'auto' }}
        >
          {deleting ? (
            <span className="spinner spinner-sm" />
          ) : (
            <Trash2 size={14} />
          )}
          {confirmDelete ? 'Confirm?' : 'Remove'}
        </button>
      </div>
    </div>
  );
}

