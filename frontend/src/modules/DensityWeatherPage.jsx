import { useCallback, useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { formatDate, formatNumber } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function DensityWeatherPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [readings, setReadings] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [filters, setFilters] = useState({ saltpanId: '', abnormalOnly: false, startDate: '', endDate: '' });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    axiosClient.get('/saltpans?limit=100').then((r) => setSaltpans(r.data.data || [])).catch(() => {});
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ limit: 50 });
      if (filters.saltpanId) p.set('saltpanId', filters.saltpanId);
      if (filters.abnormalOnly) p.set('abnormalOnly', 'true');
      if (filters.startDate) p.set('startDate', filters.startDate);
      if (filters.endDate) p.set('endDate', filters.endDate);

      const dRes = await axiosClient.get(`/density-readings?${p.toString()}`);
      setReadings(dRes.data.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filters, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  return (
    <div>
      <PageHeader
        title="Brine Monitoring — Pan Data Mapped Readings"
        subtitle={
          user?.role === 'SUPERVISOR'
            ? 'Brine density (°Bé), water level, and temperature readings mapped automatically from Supervisor Pan Data entries.'
            : 'Consolidated brine density readings and threshold alerts mapped automatically from Pan Data entries.'
        }
      />

      <div className="filter-bar">
        <div className="form-group">
          <label className="form-label">Saltpan</label>
          <select className="form-control" value={filters.saltpanId} onChange={(e) => setFilters({ ...filters, saltpanId: e.target.value })}>
            <option value="">All Saltpans</option>
            {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">From</label>
          <input type="date" className="form-control" value={filters.startDate} onChange={(e) => setFilters({ ...filters, startDate: e.target.value })} />
        </div>
        <div className="form-group">
          <label className="form-label">To</label>
          <input type="date" className="form-control" value={filters.endDate} onChange={(e) => setFilters({ ...filters, endDate: e.target.value })} />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <input type="checkbox" checked={filters.abnormalOnly} onChange={(e) => setFilters({ ...filters, abnormalOnly: e.target.checked })} />
          <span>Abnormal Alerts Only</span>
        </label>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title"><Gauge size={16} /> Brine Density &amp; Temperature (Mapped from Pan Data)</span>
        </div>
        <DataTable
          keyField="ReadingId"
          loading={loading}
          rows={readings}
          emptyMessage="No brine readings mapped from Pan Data yet."
          columns={[
            { key: 'ReadingDate', label: 'Date', render: (r) => formatDate(r.ReadingDate) },
            { key: 'Location', label: 'Area', render: (r) => r.Location || '-' },
            { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber} — ${r.PanName}` },
            { key: 'DensityBe', label: 'Density (°Bé)', align: 'right', render: (r) => <strong>{formatNumber(r.DensityBe, 2)}</strong> },
            { key: 'WaterLevelCm', label: 'Water Level (cm)', align: 'right', render: (r) => formatNumber(r.WaterLevelCm, 1) },
            { key: 'TemperatureC', label: 'Temp (°C)', align: 'right', render: (r) => r.TemperatureC !== null ? formatNumber(r.TemperatureC, 1) : '-' },
            { key: 'IsAbnormal', label: 'Alert', render: (r) => r.IsAbnormal ? <StatusBadge status="BREAKDOWN" /> : <StatusBadge status="ACTIVE" /> },
            { key: 'RecordedByName', label: 'Recorded By' },
            { key: 'Remarks', label: 'Remarks', render: (r) => r.Remarks || '-' },
            { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
          ]}
        />
      </div>
    </div>
  );
}
