import { useEffect, useRef, useState } from 'react';
import { Edit3 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import PageHeader from '../components/PageHeader';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';

const showValue = (value, digits = 0) => (
  value === null || value === undefined || value === '' ? '—' : formatNumber(value, digits)
);

export default function AllPansPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const toastRef = useRef(toast);
  const [entryDate, setEntryDate] = useState(todayIso());
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [plots, setPlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingPlot, setEditingPlot] = useState(null);
  const [height, setHeight] = useState('');
  const [width, setWidth] = useState('');
  const [saving, setSaving] = useState(false);
  const canMaintain = user?.role === 'SUPERVISOR';

  useEffect(() => { toastRef.current = toast; }, [toast]);

  useEffect(() => {
    let active = true;
    axiosClient.get(`/location-plots?date=${entryDate}`)
      .then((response) => {
        if (active) setPlots(response.data.data.plots || []);
      })
      .catch((error) => {
        if (active) toastRef.current.error(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [entryDate, refreshVersion]);

  const openEdit = (plot) => {
    setEditingPlot(plot);
    setHeight(String(plot.MasterPanHeightM ?? 100));
    setWidth(String(plot.MasterPanWidthM ?? 40));
  };

  const saveDimensions = async (event) => {
    event.preventDefault();
    if (!editingPlot) return;
    setSaving(true);
    try {
      await axiosClient.put(`/location-plots/${editingPlot.PlotId}`, {
        panHeightM: Number(height),
        panWidthM: Number(width),
      });
      toast.success('Pan dimensions updated');
      setEditingPlot(null);
      setLoading(true);
      setRefreshVersion((value) => value + 1);
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="All Pans"
        subtitle="Authoritative source plots and counts. Dimensions default to 100 m height and 40 m width; unknown land area is not inferred."
        actions={(
          <div className="form-group">
            <label className="form-label" htmlFor="all-pans-date">Daily readings date</label>
            <input id="all-pans-date" type="date" className="form-control" value={entryDate} onChange={(event) => { setLoading(true); setEntryDate(event.target.value); }} />
          </div>
        )}
      />
      <div className="card">
        <DataTable
          keyField="PlotId"
          loading={loading}
          rows={plots}
          emptyMessage="No assigned or active source plots found."
          columns={[
            { key: 'LocationCode', label: 'Location' },
            { key: 'PlotName', label: 'Plot / area' },
            { key: 'PatthyCount', label: 'Patthy count', render: (row) => `${showValue(row.MasterPatthyCount)} (source)` },
            { key: 'TheppamCount', label: 'Theppam count', render: (row) => `${showValue(row.MasterTheppamCount)}${row.TheppamHasStar ? '*' : ''} (source)` },
            { key: 'MasterPanHeightM', label: 'Height (m)', render: (row) => showValue(row.MasterPanHeightM, 2) },
            { key: 'MasterPanWidthM', label: 'Width (m)', render: (row) => showValue(row.MasterPanWidthM, 2) },
            { key: 'PatthyTemperatureC', label: 'Patthy temp (°C)', render: (row) => showValue(row.PatthyTemperatureC, 1) },
            { key: 'TheppamTemperatureC', label: 'Theppam temp (°C)', render: (row) => showValue(row.TheppamTemperatureC, 1) },
            { key: 'BrineDensityBe', label: 'Density (°Bé)', render: (row) => showValue(row.HasEntryForSelectedDate ? row.BrineDensityBe : null, 2) },
            { key: 'BrineLevelCm', label: 'Brine (cm)', render: (row) => showValue(row.HasEntryForSelectedDate ? row.BrineLevelCm : null, 2) },
            { key: 'HarvestStartDate', label: 'Harvest cycle start', render: (row) => formatDate(row.HarvestStartDate) },
            {
              key: 'water',
              label: 'Water flow',
              render: (row) => row.WaterFlowStatus === null || row.WaterFlowStatus === undefined
                ? '—'
                : row.WaterFlowStatus ? 'Flowing' : 'Not flowing',
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (row) => canMaintain && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => openEdit(row)}>
                  <Edit3 size={13} /> Edit dimensions
                </button>
              ),
            },
          ]}
        />
        <div className="card-body text-muted" style={{ fontSize: 12 }}>
          Source counts come from the supplied data; starred Theppam values are flagged in that source. Manager and MD have read-only access. Supervisors can maintain dimensions for assigned pans.
        </div>
      </div>

      <Modal
        isOpen={Boolean(editingPlot)}
        onClose={() => { if (!saving) setEditingPlot(null); }}
        title={editingPlot ? `Pan dimensions — ${editingPlot.LocationCode} / ${editingPlot.PlotName}` : ''}
        footer={null}
      >
        <form onSubmit={saveDimensions}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label" htmlFor="all-pan-height">Height (m) *</label>
              <input id="all-pan-height" type="number" min="0.01" max="500" step="0.01" required className="form-control" value={height} onChange={(event) => setHeight(event.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="all-pan-width">Width (m) *</label>
              <input id="all-pan-width" type="number" min="0.01" max="500" step="0.01" required className="form-control" value={width} onChange={(event) => setWidth(event.target.value)} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setEditingPlot(null)}>Cancel</button>
            <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Saving...' : 'Save dimensions'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
