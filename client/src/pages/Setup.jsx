import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpDown,
  CheckCircle,
  ChevronRight,
  FileSpreadsheet,
  Columns,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';

export default function Setup({ showToast }) {
  const navigate = useNavigate();

  // Step 1 — Select Sheet
  const [sheets, setSheets] = useState([]);
  const [loadingSheets, setLoadingSheets] = useState(true);
  const [selectedSheet, setSelectedSheet] = useState(null);

  // Step 2 — Select Date Column
  const [dateColumns, setDateColumns] = useState([]);
  const [allColumns, setAllColumns] = useState([]);
  const [sheetName, setSheetName] = useState('');
  const [loadingColumns, setLoadingColumns] = useState(false);
  const [selectedColumn, setSelectedColumn] = useState(null);

  // Step 3 — Direction & Submit
  const [direction, setDirection] = useState('ASCENDING');
  const [creating, setCreating] = useState(false);

  // Fetch sheets on mount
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

  // Fetch columns when a sheet is selected
  const handleSheetSelect = async (sheetId) => {
    if (!sheetId) {
      setSelectedSheet(null);
      setDateColumns([]);
      setSelectedColumn(null);
      return;
    }
    setSelectedSheet(sheetId);
    setSelectedColumn(null);
    setLoadingColumns(true);

    try {
      const data = await api.getColumns(sheetId);
      setDateColumns(data.dateColumns);
      setAllColumns(data.allColumns);
      setSheetName(data.sheetName);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingColumns(false);
    }
  };

  const handleCreate = async () => {
    if (!selectedSheet || !selectedColumn) return;

    const col = dateColumns.find((c) => c.id === selectedColumn) ||
      allColumns.find((c) => c.id === selectedColumn);
    const sheet = sheets.find((s) => s.id === selectedSheet);

    setCreating(true);
    try {
      await api.createConfig({
        sheetId: selectedSheet,
        sheetName: sheet?.name || sheetName,
        columnId: selectedColumn,
        columnName: col?.title || 'Date',
        direction,
      });
      showToast(`Auto-sort enabled for "${sheet?.name || sheetName}"!`);
      navigate('/');
    } catch (err) {
      showToast(err.message, 'error');
      setCreating(false);
    }
  };

  // Determine current step
  const currentStep = !selectedSheet ? 1 : !selectedColumn ? 2 : 3;

  return (
    <div className="setup-container">
      <Link
        to="/"
        className="btn btn-ghost btn-sm"
        style={{ marginBottom: 20 }}
      >
        <ArrowLeft size={16} />
        Back to Dashboard
      </Link>

      <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 4 }}>
        Set Up Auto-Sort
      </h1>
      <p className="text-muted" style={{ marginBottom: 24 }}>
        Choose a sheet, pick the date column, and you're done.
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
          Column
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
              value={selectedSheet || ''}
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

      {/* Step 2: Select Date Column */}
      {selectedSheet && (
        <div className="card mb-4">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Columns size={18} />
              <strong>Select Date Column</strong>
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
                No date-type columns found in this sheet. The sheet needs at
                least one column of type DATE or DATETIME.
                {allColumns.length > 0 && (
                  <details style={{ marginTop: 8 }}>
                    <summary style={{ cursor: 'pointer' }}>
                      Available columns ({allColumns.length})
                    </summary>
                    <ul style={{ marginTop: 4, paddingLeft: 20 }}>
                      {allColumns.map((c) => (
                        <li key={c.id}>
                          {c.title} ({c.type})
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ) : (
              <>
                <select
                  className="form-select"
                  value={selectedColumn || ''}
                  onChange={(e) => setSelectedColumn(e.target.value)}
                >
                  <option value="">— Choose a date column —</option>
                  {dateColumns.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.title} ({col.type})
                    </option>
                  ))}
                </select>
                <p className="form-hint">
                  Only columns of type DATE / DATETIME are shown.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Step 3: Direction & Confirm */}
      {selectedColumn && (
        <div className="card mb-4">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ArrowUpDown size={18} />
              <strong>Sort Direction</strong>
            </div>
          </div>
          <div className="card-body">
            <div className="direction-toggle">
              <button
                className={`direction-option ${direction === 'ASCENDING' ? 'active' : ''}`}
                onClick={() => setDirection('ASCENDING')}
              >
                ↑ Ascending (Oldest First)
              </button>
              <button
                className={`direction-option ${direction === 'DESCENDING' ? 'active' : ''}`}
                onClick={() => setDirection('DESCENDING')}
              >
                ↓ Descending (Newest First)
              </button>
            </div>

            <div
              style={{
                marginTop: 24,
                padding: 16,
                background: 'var(--primary-light)',
                borderRadius: 'var(--radius)',
                fontSize: 14,
              }}
            >
              <strong>Summary:</strong> Whenever a row is added or updated in{' '}
              <em>"{sheetName}"</em>, the sheet will be automatically sorted by{' '}
              <em>
                "
                {dateColumns.find((c) => c.id === selectedColumn)?.title ||
                  'Date'}
                "
              </em>{' '}
              in <strong>{direction === 'ASCENDING' ? 'ascending' : 'descending'}</strong>{' '}
              order.
            </div>

            <button
              className="btn btn-primary"
              onClick={handleCreate}
              disabled={creating}
              style={{ width: '100%', justifyContent: 'center', marginTop: 20 }}
            >
              {creating ? (
                <span className="spinner spinner-sm" />
              ) : (
                <Sparkles size={16} />
              )}
              {creating ? 'Setting up…' : 'Enable Auto-Sort'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

