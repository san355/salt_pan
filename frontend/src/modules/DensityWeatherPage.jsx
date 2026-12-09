import { useCallback, useEffect, useState } from 'react';
import { CloudRain, Plus } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import { formatDate, formatNumber, todayIso } from '../utils/formatters';
import { formatPanLabel } from '../utils/panDisplay';

export default function DensityWeatherPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canWrite = user?.role === 'SUPERVISOR';
  const [tab, setTab] = useState('density');
  const [readings, setReadings] = useState([]);
  const [weatherLogs, setWeatherLogs] = useState([]);
  const [saltpans, setSaltpans] = useState([]);
  const [filters, setFilters] = useState({ saltpanId: '', abnormalOnly: false, startDate: '', endDate: '' });
  const [loading, setLoading] = useState(true);

  const [densityModal, setDensityModal] = useState(false);
  const [weatherModal, setWeatherModal] = useState(false);

  const [dForm, setDForm] = useState({
    readingDate: todayIso(),
    saltpanId: '',
    readingTime: '07:30',
    sessionType: 'MORNING',
    densityBe: '',
    waterLevelCm: '',
    temperatureC: '',
    weatherCondition: 'Sunny',
    remarks: '',
  });
  const [wForm, setWForm] = useState({
    logDate: todayIso(),
    saltpanId: '',
    rainfallMm: '0',
    temperatureMinC: '',
    temperatureMaxC: '',
    humidityPct: '',
    windSpeedKmh: '',
    weatherCondition: 'Clear & Sunny',
    remarks: '',
  });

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

      const [dRes, wRes] = await Promise.all([
        axiosClient.get(`/density-readings?${p.toString()}`),
        axiosClient.get('/weather-logs?limit=30'),
      ]);
      setReadings(dRes.data.data || []);
      setWeatherLogs(wRes.data.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filters, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleDensitySubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/density-readings', {
        readingDate: dForm.readingDate,
        saltpanId: Number(dForm.saltpanId),
        readingTime: dForm.readingTime,
        sessionType: dForm.sessionType,
        densityBe: Number(dForm.densityBe),
        waterLevelCm: Number(dForm.waterLevelCm),
        temperatureC: dForm.temperatureC ? Number(dForm.temperatureC) : null,
        weatherCondition: dForm.weatherCondition,
        remarks: dForm.remarks,
      });
      toast.success('Brine density reading saved');
      setDensityModal(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleWeatherSubmit = async (e) => {
    e.preventDefault();
    try {
      await axiosClient.post('/weather-logs', {
        logDate: wForm.logDate,
        saltpanId: wForm.saltpanId ? Number(wForm.saltpanId) : null,
        rainfallMm: Number(wForm.rainfallMm || 0),
        temperatureMinC: wForm.temperatureMinC ? Number(wForm.temperatureMinC) : null,
        temperatureMaxC: wForm.temperatureMaxC ? Number(wForm.temperatureMaxC) : null,
        humidityPct: wForm.humidityPct ? Number(wForm.humidityPct) : null,
        windSpeedKmh: wForm.windSpeedKmh ? Number(wForm.windSpeedKmh) : null,
        weatherCondition: wForm.weatherCondition,
        remarks: wForm.remarks,
      });
      toast.success('Weather & rainfall log saved');
      setWeatherModal(false);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const chartData = [...readings].reverse().map((r) => ({
    label: `${formatDate(r.ReadingDate)} ${r.PanNumber}`,
    DensityBe: Number(r.DensityBe),
    WaterLevelCm: Number(r.WaterLevelCm),
  }));

  return (
    <div>
      <PageHeader
        title={canWrite ? 'Density & Weather — Entry' : 'Density & Weather — Review'}
        subtitle={canWrite
          ? 'Record pan-wise density and weather readings for assigned pans.'
          : 'Read-only density and weather records with flagged readings.'}
        actions={canWrite && (
          <>
            <button type="button" className="btn btn-outline" onClick={() => setWeatherModal(true)}>
              <CloudRain size={15} /> Log Weather / Rainfall
            </button>
            <button type="button" className="btn btn-teal" onClick={() => setDensityModal(true)}>
              <Plus size={15} /> New Density Reading
            </button>
          </>
        )}
      />

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'density' ? 'active' : ''}`} onClick={() => setTab('density')}>Brine Density Readings</button>
        <button type="button" className={`tab-btn ${tab === 'weather' ? 'active' : ''}`} onClick={() => setTab('weather')}>Weather & Rainfall Logs</button>
      </div>

      {tab === 'density' ? (
        <>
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

          <div className="card mb-4">
            <div className="card-header"><span className="card-title">Density (°Bé) & Water Level Trend</span></div>
            <div className="card-body chart-box">
              <ResponsiveContainer>
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="DensityBe" name="Density (°Bé)" stroke="#0d6e6e" strokeWidth={2} />
                  <Line type="monotone" dataKey="WaterLevelCm" name="Water Level (cm)" stroke="#0f2942" strokeWidth={1.5} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card">
            <DataTable
              keyField="ReadingId"
              loading={loading}
              rows={readings}
              columns={[
                { key: 'ReadingDate', label: 'Date', render: (r) => formatDate(r.ReadingDate) },
                { key: 'PanNumber', label: 'Saltpan', render: (r) => `${r.PanNumber} — ${r.PanName}` },
                { key: 'SessionType', label: 'Session' },
                { key: 'DensityBe', label: 'Density (°Bé)', align: 'right', render: (r) => <strong>{formatNumber(r.DensityBe, 2)}</strong> },
                { key: 'WaterLevelCm', label: 'Water Level (cm)', align: 'right', render: (r) => formatNumber(r.WaterLevelCm, 1) },
                { key: 'TemperatureC', label: 'Temp (°C)', align: 'right', render: (r) => r.TemperatureC !== null ? formatNumber(r.TemperatureC, 1) : '-' },
                { key: 'WeatherCondition', label: 'Weather' },
                { key: 'IsAbnormal', label: 'Alert', render: (r) => r.IsAbnormal ? <StatusBadge status="BREAKDOWN" /> : <StatusBadge status="ACTIVE" /> },
                { key: 'RecordedByName', label: 'Recorded By' },
              ]}
            />
          </div>
        </>
      ) : (
        <div className="card">
          <DataTable
            keyField="WeatherLogId"
            loading={loading}
            rows={weatherLogs}
            columns={[
              { key: 'LogDate', label: 'Date', render: (r) => formatDate(r.LogDate) },
              { key: 'PanNumber', label: 'Scope', render: (r) => r.PanNumber || 'Plant-Wide' },
              { key: 'WeatherCondition', label: 'Condition' },
              { key: 'RainfallMm', label: 'Rainfall (mm)', align: 'right', render: (r) => formatNumber(r.RainfallMm, 2) },
              { key: 'TemperatureMaxC', label: 'Max Temp (°C)', align: 'right', render: (r) => r.TemperatureMaxC !== null ? formatNumber(r.TemperatureMaxC, 1) : '-' },
              { key: 'HumidityPct', label: 'Humidity %', align: 'right', render: (r) => r.HumidityPct !== null ? formatNumber(r.HumidityPct, 1) : '-' },
              { key: 'WindSpeedKmh', label: 'Wind (km/h)', align: 'right', render: (r) => r.WindSpeedKmh !== null ? formatNumber(r.WindSpeedKmh, 1) : '-' },
              { key: 'RecordedByName', label: 'Recorded By' },
            ]}
          />
        </div>
      )}

      {canWrite && <Modal isOpen={densityModal} onClose={() => setDensityModal(false)} title="Record Brine Density Reading">
        <form onSubmit={handleDensitySubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input type="date" className="form-control" required value={dForm.readingDate} onChange={(e) => setDForm({ ...dForm, readingDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Saltpan *</label>
              <select className="form-control" required value={dForm.saltpanId} onChange={(e) => setDForm({ ...dForm, saltpanId: e.target.value })}>
                <option value="">Select Saltpan</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Session</label>
              <select className="form-control" value={dForm.sessionType} onChange={(e) => setDForm({ ...dForm, sessionType: e.target.value })}>
                <option value="MORNING">Morning</option>
                <option value="EVENING">Evening</option>
                <option value="CUSTOM">Custom Time</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Reading Time *</label>
              <input type="time" className="form-control" required value={dForm.readingTime} onChange={(e) => setDForm({ ...dForm, readingTime: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Density (°Bé) *</label>
              <input type="number" step="0.01" min="0" max="45" className="form-control" required value={dForm.densityBe} onChange={(e) => setDForm({ ...dForm, densityBe: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Water Level (cm) *</label>
              <input type="number" step="0.1" min="0" className="form-control" required value={dForm.waterLevelCm} onChange={(e) => setDForm({ ...dForm, waterLevelCm: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Temperature (°C)</label>
              <input type="number" step="0.1" className="form-control" value={dForm.temperatureC} onChange={(e) => setDForm({ ...dForm, temperatureC: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Weather Condition</label>
              <input className="form-control" value={dForm.weatherCondition} onChange={(e) => setDForm({ ...dForm, weatherCondition: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">Remarks</label>
              <input className="form-control" value={dForm.remarks} onChange={(e) => setDForm({ ...dForm, remarks: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setDensityModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-teal">Save Reading</button>
          </div>
        </form>
      </Modal>}

      {canWrite && <Modal isOpen={weatherModal} onClose={() => setWeatherModal(false)} title="Log Weather & Rainfall">
        <form onSubmit={handleWeatherSubmit}>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Date *</label>
              <input type="date" className="form-control" required value={wForm.logDate} onChange={(e) => setWForm({ ...wForm, logDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Saltpan (Optional)</label>
              <select className="form-control" value={wForm.saltpanId} onChange={(e) => setWForm({ ...wForm, saltpanId: e.target.value })}>
                <option value="">Plant-Wide</option>
                {saltpans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{formatPanLabel(p)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Weather Condition *</label>
              <input className="form-control" required value={wForm.weatherCondition} onChange={(e) => setWForm({ ...wForm, weatherCondition: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Rainfall (mm)</label>
              <input type="number" step="0.1" min="0" className="form-control" value={wForm.rainfallMm} onChange={(e) => setWForm({ ...wForm, rainfallMm: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Max Temp (°C)</label>
              <input type="number" step="0.1" className="form-control" value={wForm.temperatureMaxC} onChange={(e) => setWForm({ ...wForm, temperatureMaxC: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Wind Speed (km/h)</label>
              <input type="number" step="0.1" className="form-control" value={wForm.windSpeedKmh} onChange={(e) => setWForm({ ...wForm, windSpeedKmh: e.target.value })} />
            </div>
          </div>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setWeatherModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Weather Log</button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
