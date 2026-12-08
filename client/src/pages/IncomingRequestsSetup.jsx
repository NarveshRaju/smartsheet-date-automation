import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle,
  FileSpreadsheet,
  Columns,
  Sparkles,
  CalendarClock,
} from 'lucide-react';
import { api } from '../api';

export default function IncomingRequestsSetup({ showToast }) {
  const navigate = useNavigate();

  // Step 1 — Select Sheet
  const [sheets, setSheets] = useState([]);
  const [loadingSheets, setLoadingSheets] = useState(true);
  const [selectedSheet, setSelectedSheet] = useState('');

  // Step 2 — Select Event Name & Start Date Columns
  const [dateColumns, setDateColumns] = useState([]);
  const [allColumns, setAllColumns] = useState([]);
  const [sheetName, setSheetName] = useState('');
  const [loadingColumns, setLoadingColumns] = useState(false);
  const [selectedEventColumn, setSelectedEventColumn] = useState('');
  const [selectedDateColumn, setSelectedDateColumn] = useState('');

  // Step 3 — Threshold & Submit
  const [daysThreshold, setDaysThreshold] = useState(60);
  const [timezone] = useState(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const data = await api.getSheets();
        setSheets(data.sheets);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoadingSheets(false);
      }
    })();
  }, []);

  const handleSheetSelect = async (sheetId) => {
    setSelectedSheet(sheetId);
    setSelectedEventColumn('');
    setSelectedDateColumn('');
    setDateColumns([]);
    setAllColumns([]);

    if (!sheetId) return;

    setLoadingColumns(true);
    try {
      const data = await api.getColumns(sheetId);
      setDateColumns(data.dateColumns);
      setAllColumns(data.allColumns);
      setSheetName(data.sheetName);

      // Auto-select "Event Name" or primary column
      const eventCol =
        data.allColumns.find((c) => c.title?.trim().toLowerCase() === 'event name') ||
        data.allColumns.find((c) => c.primary) ||
        data.allColumns[0];
      if (eventCol) setSelectedEventColumn(eventCol.id);

      // Auto-select "Start Date" column if present
      const startCol =
        data.dateColumns.find((c) => c.title?.trim().toLowerCase() === 'start date') ||
        data.dateColumns[0];
      if (startCol) setSelectedDateColumn(startCol.id);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingColumns(false);
    }
  };

  const handleCreate = async () => {
    if (!selectedSheet || !selectedEventColumn || !selectedDateColumn) return;

    const eventCol = allColumns.find((c) => c.id === selectedEventColumn);
    const dateCol = dateColumns.find((c) => c.id === selectedDateColumn);
    const sheet = sheets.find((s) => s.id === selectedSheet);

    setCreating(true);
    try {
      await api.createIncomingRequestConfig({
        sheetId: selectedSheet,
        sheetName: sheet?.name || sheetName,
        eventColumnId: selectedEventColumn,
        eventColumnName: eventCol?.title || 'Event Name',
        startDateColumnId: selectedDateColumn,
        startDateColumnName: dateCol?.title || 'Start Date',
        daysThreshold: Number(daysThreshold) || 60,
        timezone,
      });
      showToast(`Incoming Requests rule enabled for "${sheet?.name || sheetName}"!`);
      navigate('/incoming-requests');
    } catch (err) {
      showToast(err.message, 'error');
      setCreating(false);
    }
  };

  const currentStep = !selectedSheet
    ? 1
    : !selectedEventColumn || !selectedDateColumn
    ? 2
    : 3;

  return (
    <div className="setup-container">
      <Link
        to="/incoming-requests"
        className="btn btn-ghost btn-sm"
        style={{ marginBottom: 20 }}
      >
        <ArrowLeft size={16} />
        Back to Incoming Requests
      </Link>

      <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 4 }}>
        Set Up Incoming Requests Triage
      </h1>
      <p className="text-muted" style={{ marginBottom: 24 }}>
        Automatically organize rows inside <strong>INCOMING REQUESTS</strong> based on their Start Date relative to <strong>Backlog</strong>.
      </p>

      {/* Steps indicator */}
      <div className="setup-steps">
        <div className={`step ${currentStep === 1 ? 'active' : currentStep > 1 ? 'completed' : ''}`}>
          <span className="step-number">
            {currentStep > 1 ? <CheckCircle size={16} /> : '1'}
          </span>
          Sheet
        </div>
        <div className="step-connector" />
        <div className={`step ${currentStep === 2 ? 'active' : currentStep > 2 ? 'completed' : ''}`}>
          <span className="step-number">
            {currentStep > 2 ? <CheckCircle size={16} /> : '2'}
          </span>
          Columns
        </div>
        <div className="step-connector" />
        <div className={`step ${currentStep === 3 ? 'active' : ''}`}>
          <span className="step-number">3</span>
          Confirm
        </div>
      </div>

      {/* Step 1: Select Sheet */}
      <div className="card mb-4">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileSpreadsheet size={18} />
            <strong>Select Sheet</strong>
          </div>
        </div>
        <div className="card-body">
          {loadingSheets ? (
            <div style={{ textAlign: 'center', padding: 20 }}>
              <span className="spinner" />
              <p className="text-muted mt-2">Loading your sheets…</p>
            </div>
          ) : (
            <select
              className="form-select"
              value={selectedSheet}
              onChange={(e) => handleSheetSelect(e.target.value)}
            >
              <option value="">— Choose a sheet —</option>
              {sheets.map((sheet) => (
                <option key={sheet.id} value={sheet.id}>
                  {sheet.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Step 2: Select Columns */}
      {selectedSheet && (
        <div className="card mb-4">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Columns size={18} />
              <strong>Select Columns</strong>
            </div>
          </div>
          <div className="card-body">
            {loadingColumns ? (
              <div style={{ textAlign: 'center', padding: 20 }}>
                <span className="spinner" />
                <p className="text-muted mt-2">Loading columns…</p>
              </div>
            ) : dateColumns.length === 0 ? (
              <div className="error-box">
                No DATE / DATETIME columns found in this sheet. At least one date column is needed for Start Date.
              </div>
            ) : (
              <>
                <div className="form-group">
                  <label className="form-label" htmlFor="eventCol">
                    Event Name Column (contains &quot;INCOMING REQUESTS&quot; &amp; &quot;Backlog&quot;)
                  </label>
                  <select
                    id="eventCol"
                    className="form-select"
                    value={selectedEventColumn}
                    onChange={(e) => setSelectedEventColumn(e.target.value)}
                  >
                    <option value="">— Choose event name column —</option>
                    {allColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title} {col.primary ? '(Primary)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="startDateCol">
                    Start Date Column
                  </label>
                  <select
                    id="startDateCol"
                    className="form-select"
                    value={selectedDateColumn}
                    onChange={(e) => setSelectedDateColumn(e.target.value)}
                  >
                    <option value="">— Choose start date column —</option>
                    {dateColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.title} ({col.type})
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Step 3: Window & Confirm */}
      {selectedEventColumn && selectedDateColumn && (
        <div className="card mb-4">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CalendarClock size={18} />
              <strong>Triage Rules</strong>
            </div>
          </div>
          <div className="card-body">
            <div className="form-group">
              <label className="form-label" htmlFor="daysThreshold">
                Day Threshold Window
              </label>
              <input
                id="daysThreshold"
                type="number"
                min="1"
                max="365"
                className="form-input"
                value={daysThreshold}
                onChange={(e) => setDaysThreshold(e.target.value)}
              />
              <p className="form-hint">Default is 60 days from today.</p>
            </div>

            <div
              style={{
                padding: 16,
                background: 'var(--primary-light)',
                borderRadius: 'var(--radius)',
                fontSize: 13,
                lineHeight: 1.6,
              }}
            >
              <strong>How it works in &quot;{sheetName}&quot;:</strong>
              <ul style={{ marginTop: 8, paddingLeft: 20 }}>
                <li>
                  Rows added under <strong>INCOMING REQUESTS</strong> with Start Date within the next{' '}
                  <strong>{daysThreshold || 60} days</strong> are placed <strong>above Backlog</strong>.
                </li>
                <li>
                  Rows with Start Date beyond <strong>{daysThreshold || 60} days</strong> are moved{' '}
                  <strong>below Backlog and indented</strong> inside it.
                </li>
                <li>
                  Rows inside <strong>Backlog</strong> whose Start Date falls within the next{' '}
                  <strong>{daysThreshold || 60} days</strong> are automatically promoted{' '}
                  <strong>above Backlog</strong> (still inside INCOMING REQUESTS).
                </li>
              </ul>
            </div>

            <button
              className="btn btn-primary"
              onClick={handleCreate}
              disabled={creating}
              style={{ width: '100%', justifyContent: 'center', marginTop: 20 }}
            >
              {creating ? <span className="spinner spinner-sm" /> : <Sparkles size={16} />}
              {creating ? 'Setting up…' : 'Enable Incoming Requests Watcher'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
