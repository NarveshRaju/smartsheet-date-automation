import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, FileSpreadsheet, Activity } from 'lucide-react';
import { api } from '../api';
import ConfigCard from '../components/ConfigCard';
import ActivityLog from '../components/ActivityLog';

export default function Dashboard({ showToast }) {
  const [configs, setConfigs] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchData = async () => {
    try {
      const [configData, logData] = await Promise.all([
        api.getConfigs(),
        api.getLogs(),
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
    // Refresh every 30 seconds
    const interval = setInterval(fetchData, 30000);
    return () => clearInterval(interval);
  }, []);

  const handleToggle = async (id) => {
    try {
      const data = await api.toggleConfig(id);
      setConfigs((prev) =>
        prev.map((c) =>
          c.id === id ? { ...c, enabled: data.enabled ? 1 : 0 } : c
        )
      );
      showToast(data.enabled ? 'Auto-sort resumed' : 'Auto-sort paused');
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleSort = async (id) => {
    try {
      await api.triggerSort(id);
      showToast('Sheet sorted successfully!');
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleDelete = async (id) => {
    try {
      await api.deleteConfig(id);
      setConfigs((prev) => prev.filter((c) => c.id !== id));
      showToast('Auto-sort removed');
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
          <h1>Dashboard</h1>
          <p>Manage your auto-sort configurations</p>
        </div>
        <Link to="/setup" className="btn btn-primary">
          <Plus size={16} />
          Add Auto-Sort
        </Link>
      </div>

      {configs.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <FileSpreadsheet size={48} />
            <h3>No auto-sort configurations yet</h3>
            <p>
              Set up your first auto-sort to keep a Smartsheet sorted by date
              automatically.
            </p>
            <Link to="/setup" className="btn btn-primary">
              <Plus size={16} />
              Add Your First Auto-Sort
            </Link>
          </div>
        </div>
      ) : (
        <div className="configs-grid">
          {configs.map((config) => (
            <ConfigCard
              key={config.id}
              config={config}
              onToggle={handleToggle}
              onSort={handleSort}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      <div className="activity-section">
        <h2>
          <Activity size={20} />
          Recent Activity
        </h2>
        <ActivityLog logs={logs} />
      </div>
    </div>
  );
}

