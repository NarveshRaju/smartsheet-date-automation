import {
  ArrowUpDown,
  CheckCircle,
  XCircle,
  Plus,
  Pause,
  Play,
  Activity,
} from 'lucide-react';

const iconMap = {
  sorted: { Icon: ArrowUpDown, cls: 'sorted' },
  organized: { Icon: CheckCircle, cls: 'sorted' },
  info: { Icon: Activity, cls: 'created' },
  created: { Icon: Plus, cls: 'created' },
  error: { Icon: XCircle, cls: 'error' },
  enabled: { Icon: Play, cls: 'enabled' },
  disabled: { Icon: Pause, cls: 'disabled' },
};

export default function ActivityLog({ logs }) {
  if (!logs || logs.length === 0) {
    return (
      <div className="card">
        <div className="card-body" style={{ textAlign: 'center', color: 'var(--gray-400)', padding: '32px' }}>
          No activity yet
        </div>
      </div>
    );
  }

  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(dateStr + (dateStr.endsWith('Z') ? '' : 'Z'));
    return d.toLocaleString();
  };

  return (
    <div className="card">
      <ul className="activity-list">
        {logs.map((log) => {
          const { Icon, cls } = iconMap[log.event_type] || {
            Icon: Activity,
            cls: 'created',
          };
          return (
            <li key={log.id} className="activity-item">
              <div className={`activity-icon ${cls}`}>
                <Icon size={14} />
              </div>
              <div className="activity-content">
                <div className="activity-message">{log.message}</div>
                <div className="activity-meta">
                  {log.sheet_name && <span>{log.sheet_name}</span>}
                  <span>{formatDate(log.created_at)}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

