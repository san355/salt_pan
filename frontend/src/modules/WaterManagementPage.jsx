import { useCallback, useEffect, useState } from 'react';
import { Droplets } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import KpiCard from '../components/KpiCard';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { formatDate, formatNumber, monthStartIso, todayIso } from '../utils/formatters';

export default function WaterManagementPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState('entries');
  const [waterSummary, setWaterSummary] = useState({
    waterSuppliedSummary: { dailyKL: 0, weeklyKL: 0, monthlyKL: 0, yearlyKL: 0 },
    panSuppliedReport: [],
  });
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, eRes] = await Promise.all([
        axiosClient.get(`/water-balances?startDate=${monthStartIso()}&endDate=${todayIso()}`),
        axiosClient.get('/water-entries?limit=100'),
      ]);
      setWaterSummary(bRes.data.data || {
        waterSuppliedSummary: { dailyKL: 0, weeklyKL: 0, monthlyKL: 0, yearlyKL: 0 },
        panSuppliedReport: [],
      });
      setEntries(eRes.data.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  return (
    <div>
      <PageHeader
        title="Water Management — Pan Data Field Water Supply"
        subtitle={
          user?.role === 'SUPERVISOR'
            ? 'Field water supply, water levels, and intake entries mapped automatically from Supervisor Pan Data reports.'
            : 'Consolidated field water supply entries and Daily / Weekly / Monthly / Yearly water supplied reports from Pan Data.'
        }
      />

      <div className="mb-4">
        <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8, color: 'var(--color-text)' }}>
          Total Water Supplied Report (Auto-Calculated from Supervisor Daily Reports)
        </div>
        <div className="kpi-grid">
          <KpiCard
            label="Daily Water Supplied (Today)"
            value={`${formatNumber(waterSummary.waterSuppliedSummary?.dailyKL, 2)} KL`}
            icon={Droplets}
            variant="teal"
          />
          <KpiCard
            label="Weekly Water Supplied (7 Days)"
            value={`${formatNumber(waterSummary.waterSuppliedSummary?.weeklyKL, 2)} KL`}
            icon={Droplets}
            variant="navy"
          />
          <KpiCard
            label="Monthly Water Supplied"
            value={`${formatNumber(waterSummary.waterSuppliedSummary?.monthlyKL, 2)} KL`}
            icon={Droplets}
            variant="teal"
          />
          <KpiCard
            label="Yearly Water Supplied"
            value={`${formatNumber(waterSummary.waterSuppliedSummary?.yearlyKL, 2)} KL`}
            icon={Droplets}
            variant="navy"
          />
        </div>
      </div>

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'entries' ? 'active' : ''}`} onClick={() => setTab('entries')}>
          Intake &amp; Daily Entries (Field Water Supply)
        </button>
        <button type="button" className={`tab-btn ${tab === 'supplied' ? 'active' : ''}`} onClick={() => setTab('supplied')}>
          Water Supplied (D / W / M / Y)
        </button>
      </div>

      {tab === 'entries' && (
        <div className="card">
          <div className="card-header">
            <span className="card-title"><Droplets size={16} /> Field Water Supply &amp; Intake Entries (Mapped from Pan Data)</span>
          </div>
          <DataTable
            keyField="WaterEntryId"
            loading={loading}
            rows={entries}
            emptyMessage="No water supply entries mapped from Pan Data yet."
            columns={[
              { key: 'EntryDate', label: 'Entry Date', render: (r) => formatDate(r.EntryDate) },
              { key: 'Location', label: 'Area', render: (r) => r.Location || '-' },
              { key: 'target', label: 'Saltpan / Reservoir', render: (r) => r.ReservoirName || (r.PanNumber ? `${r.PanNumber} (${r.PanName})` : '-') },
              {
                key: 'WaterSupplyDone',
                label: 'Water Supply',
                render: (r) => (
                  <span className={`status-badge ${r.WaterSupplyDone ? 'badge-success' : 'badge-neutral'}`}>
                    {r.WaterSupplyDone ? 'Supplied' : 'Reading Only'}
                  </span>
                ),
              },
              { key: 'WaterSuppliedDate', label: 'Water Supplied Date', render: (r) => r.WaterSuppliedDate ? formatDate(r.WaterSuppliedDate) : '-' },
              { key: 'IntakeKL', label: 'Water Supplied / Intake (KL)', align: 'right', render: (r) => <strong>{formatNumber(r.IntakeKL, 2)}</strong> },
              { key: 'WaterLevelCm', label: 'Water Level (cm)', align: 'right', render: (r) => formatNumber(r.WaterLevelCm, 1) },
              { key: 'RecordedByName', label: 'Supervisor' },
              { key: 'Remarks', label: 'Remarks', render: (r) => r.Remarks || '-' },
              { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
            ]}
          />
        </div>
      )}

      {tab === 'supplied' && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">
              <Droplets size={16} /> Pan-wise Total Water Supplied — Daily, Weekly, Monthly &amp; Yearly
            </span>
          </div>
          <DataTable
            keyField="SaltpanId"
            loading={loading}
            rows={waterSummary.panSuppliedReport || []}
            emptyMessage="No supervisor water supply entries recorded yet."
            columns={[
              { key: 'Location', label: 'Area' },
              { key: 'PanNumber', label: 'Pan Code' },
              { key: 'PanName', label: 'Saltpan Name' },
              { key: 'DailyKL', label: 'Daily (KL)', align: 'right', render: (r) => formatNumber(r.DailyKL, 2) },
              { key: 'WeeklyKL', label: 'Weekly (KL)', align: 'right', render: (r) => formatNumber(r.WeeklyKL, 2) },
              { key: 'MonthlyKL', label: 'Monthly (KL)', align: 'right', render: (r) => formatNumber(r.MonthlyKL, 2) },
              { key: 'YearlyKL', label: 'Yearly (KL)', align: 'right', render: (r) => <strong>{formatNumber(r.YearlyKL, 2)}</strong> },
            ]}
          />
        </div>
      )}
    </div>
  );
}
