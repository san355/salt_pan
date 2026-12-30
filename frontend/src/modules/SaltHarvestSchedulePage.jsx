import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CalendarClock, Camera, CheckCircle2, Clock, Grid,
  MapPin, PauseCircle, Plus, RefreshCw, Settings2,
} from 'lucide-react';
import axiosClient, { getErrorMessage, resolveAssetUrl } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import CameraCaptureModal from '../components/CameraCaptureModal';
import { formatDate, todayIso } from '../utils/formatters';
import { usePanLabels } from '../utils/panLabels';

function extractPanSeq(pan) {
  const name = String(pan?.panName || pan?.panNumber || '');
  const m = name.match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : Number(pan?.saltpanId || 0);
}

function sortAscending(list) {
  return [...list].sort((a, b) => extractPanSeq(a) - extractPanSeq(b) || a.saltpanId - b.saltpanId);
}

const STATUS_META = {
  DUE_TODAY: { label: 'Due Today', bg: '#fef3c7', border: '#f59e0b', color: '#92400e', badge: 'badge-warning' },
  UPCOMING: { label: 'Upcoming', bg: '#eff6ff', border: '#60a5fa', color: '#1e40af', badge: 'badge-info' },
  COMPLETED: { label: 'Completed', bg: '#dcfce7', border: '#22c55e', color: '#166534', badge: 'badge-success' },
  OVERDUE: { label: 'Overdue', bg: '#fee2e2', border: '#ef4444', color: '#991b1b', badge: 'badge-danger' },
  INACTIVE: { label: 'Inactive', bg: '#f1f5f9', border: '#cbd5e1', color: '#64748b', badge: 'badge-neutral' },
};

export default function SaltHarvestSchedulePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { patthyLabel, theppamLabel } = usePanLabels();
  const canConfig = ['MD', 'MANAGER', 'ADMIN'].includes(user?.role);
  const isReadOnlyViewer = ['MD', 'MANAGER'].includes(user?.role);
  const [panHistory, setPanHistory] = useState([]);
  const [loadingPanHistory, setLoadingPanHistory] = useState(false);

  const [loading, setLoading] = useState(true);
  const [cycleDays, setCycleDays] = useState(15);
  const [gypsumCycleDays, setGypsumCycleDays] = useState(700);
  const [summary, setSummary] = useState({
    totalPans: 0, activePans: 0, dueToday: 0, upcoming: 0, completed: 0, overdue: 0, inactive: 0,
  });
  const [filters, setFilters] = useState({ areas: [], plots: [] });
  const [rows, setRows] = useState([]);
  const [supervisors, setSupervisors] = useState([]);

  // Active filters
  const [areaFilter, setAreaFilter] = useState('');
  const [plotFilter, setPlotFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedGridArea, setSelectedGridArea] = useState('');
  const [selectedGridPlotKey, setSelectedGridPlotKey] = useState('');

  // Harvest Entry Modal
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [selectedPan, setSelectedPan] = useState(null);
  const [savingEntry, setSavingEntry] = useState(false);
  const [entryForm, setEntryForm] = useState({
    saltpanId: '',
    actualHarvestDate: todayIso(),
    harvestedQuantityMT: '',
    supervisorId: '',
    remarks: '',
    heapPhotoUrl: '',
  });
  const [uploadingHeapPhoto, setUploadingHeapPhoto] = useState(false);
  const [heapCameraOpen, setHeapCameraOpen] = useState(false);
  const [heapPhotosModalOpen, setHeapPhotosModalOpen] = useState(false);
  const [heapPhotos, setHeapPhotos] = useState([]);
  const [loadingHeapPhotos, setLoadingHeapPhotos] = useState(false);

  const openHeapPhotosModal = async () => {
    setHeapPhotosModalOpen(true);
    setLoadingHeapPhotos(true);
    try {
      const res = await axiosClient.get('/salt-harvest/history');
      setHeapPhotos((res.data?.data || []).filter((r) => Boolean(r.HeapPhotoUrl)));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingHeapPhotos(false);
    }
  };

  // Cycle Config Modal
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [configDays, setConfigDays] = useState('15');
  const [configGypsumDays, setConfigGypsumDays] = useState('700');
  const [savingConfig, setSavingConfig] = useState(false);

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    try {
      const params = { today: todayIso() };
      if (areaFilter) params.area = areaFilter;
      if (plotFilter) params.plotId = plotFilter;
      if (categoryFilter) params.category = categoryFilter;
      if (statusFilter) params.status = statusFilter;
      if (search.trim()) params.search = search.trim();

      const schedRes = await axiosClient.get('/salt-harvest/schedule', { params });
      const data = schedRes.data?.data || {};
      setCycleDays(data.saltCycleDays || data.cycleDays || 15);
      setGypsumCycleDays(data.gypsumCycleDays || 700);
      setConfigDays(String(data.saltCycleDays || data.cycleDays || 15));
      setConfigGypsumDays(String(data.gypsumCycleDays || 700));
      setSummary(data.summary || {
        totalPans: 0, activePans: 0, dueToday: 0, upcoming: 0, completed: 0, overdue: 0, inactive: 0,
      });
      setFilters(data.filters || { areas: [], plots: [] });
      setRows(data.rows || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [areaFilter, plotFilter, categoryFilter, statusFilter, search, toast]);

  useEffect(() => {
    loadSchedule();
  }, [loadSchedule]);

  useEffect(() => {
    if (canConfig) {
      axiosClient.get('/users?limit=200').then((res) => {
        const list = (res.data?.data || []).filter((u) => String(u.RoleName || u.role || '').toUpperCase() === 'SUPERVISOR');
        setSupervisors(list);
      }).catch(() => {});
    }
  }, [canConfig]);

  const groupedGrid = useMemo(() => {
    const map = new Map();
    for (const r of rows) {
      const key = `${r.area}|||${r.section}`;
      if (!map.has(key)) {
        map.set(key, { key, area: r.area, section: r.section, pans: [] });
      }
      map.get(key).pans.push(r);
    }
    return Array.from(map.values());
  }, [rows]);

  const gridAreas = useMemo(() => {
    const map = new Map();
    for (const grp of groupedGrid) {
      if (!map.has(grp.area)) {
        map.set(grp.area, {
          area: grp.area,
          plots: [],
          dueToday: 0,
          overdue: 0,
          completed: 0,
          upcoming: 0,
          inactive: 0,
          totalPans: 0,
        });
      }
      const entry = map.get(grp.area);
      let d = 0; let o = 0; let c = 0; let u = 0; let inact = 0;
      for (const p of grp.pans) {
        if (p.status === 'DUE_TODAY') d += 1;
        else if (p.status === 'OVERDUE') o += 1;
        else if (p.status === 'COMPLETED') c += 1;
        else if (p.status === 'INACTIVE') inact += 1;
        else u += 1;
      }
      entry.dueToday += d;
      entry.overdue += o;
      entry.completed += c;
      entry.upcoming += u;
      entry.inactive += inact;
      entry.totalPans += grp.pans.length;
      entry.plots.push({
        ...grp,
        dueToday: d,
        overdue: o,
        completed: c,
        upcoming: u,
        inactive: inact,
      });
    }
    return Array.from(map.values()).sort((a, b) => a.area.localeCompare(b.area));
  }, [groupedGrid]);

  const activeGridAreaObj = useMemo(() => {
    if (!gridAreas.length) return null;
    return gridAreas.find((a) => a.area === selectedGridArea) || gridAreas[0];
  }, [gridAreas, selectedGridArea]);

  const activeGridPlotObj = useMemo(() => {
    if (!activeGridAreaObj?.plots?.length) return null;
    return activeGridAreaObj.plots.find((pl) => pl.key === selectedGridPlotKey) || activeGridAreaObj.plots[0];
  }, [activeGridAreaObj, selectedGridPlotKey]);

  const openEntryModal = (pan = null) => {
    setSelectedPan(pan);
    setEntryForm({
      saltpanId: pan ? String(pan.saltpanId) : '',
      actualHarvestDate: todayIso(),
      harvestedQuantityMT: '',
      supervisorId: canConfig
        ? (supervisors[0]?.UserId ? String(supervisors[0].UserId) : '')
        : (user?.userId ? String(user.userId) : ''),
      remarks: '',
      heapPhotoUrl: '',
    });
    if (isReadOnlyViewer && pan?.saltpanId) {
      setPanHistory([]);
      setLoadingPanHistory(true);
      axiosClient.get(`/salt-harvest/history?saltpanId=${pan.saltpanId}`)
        .then((res) => setPanHistory(res.data?.data || []))
        .catch(() => setPanHistory([]))
        .finally(() => setLoadingPanHistory(false));
    }
    setEntryModalOpen(true);
  };

  const handleHeapPhotoUpload = async (file) => {
    if (!file) return;
    setUploadingHeapPhoto(true);
    try {
      const fd = new FormData();
      fd.append('photo', file);
      const up = await axiosClient.post('/pan-operations/upload-photo?folder=heap&kind=heap', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const url = up.data?.data?.url || '';
      if (url) {
        setEntryForm((prev) => ({ ...prev, heapPhotoUrl: url }));
        toast.success('Heap photo uploaded');
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setUploadingHeapPhoto(false);
    }
  };

  const handleSaveEntry = async (e) => {
    e.preventDefault();
    if (!entryForm.saltpanId) return toast.error('Please select a pan');
    const qty = Number(entryForm.harvestedQuantityMT);
    if (!Number.isFinite(qty) || qty <= 0) return toast.error('Enter harvested quantity (MT) > 0');

    setSavingEntry(true);
    try {
      const res = await axiosClient.post('/salt-harvest/entries', {
        saltpanId: Number(entryForm.saltpanId),
        actualHarvestDate: entryForm.actualHarvestDate || todayIso(),
        harvestedQuantityMT: qty,
        supervisorId: entryForm.supervisorId ? Number(entryForm.supervisorId) : undefined,
        remarks: entryForm.remarks.trim() || undefined,
        heapPhotoUrl: entryForm.heapPhotoUrl || undefined,
      });
      toast.success(res.data?.message || 'Harvest entry recorded and next cycle scheduled.');
      setEntryModalOpen(false);
      await loadSchedule();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingEntry(false);
    }
  };

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    const sDays = parseInt(configDays, 10);
    const gDays = parseInt(configGypsumDays, 10);
    if (!Number.isFinite(sDays) || sDays < 1 || sDays > 3650) {
      return toast.error(`Enter a valid ${patthyLabel} interval between 1 and 3650 days.`);
    }
    if (!Number.isFinite(gDays) || gDays < 1 || gDays > 3650) {
      return toast.error(`Enter a valid ${theppamLabel} interval between 1 and 3650 days.`);
    }
    setSavingConfig(true);
    try {
      const res = await axiosClient.put('/salt-harvest/config', { saltCycleDays: sDays, gypsumCycleDays: gDays });
      toast.success(res.data?.message || 'Harvesting schedule intervals updated.');
      setConfigModalOpen(false);
      await loadSchedule();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingConfig(false);
    }
  };

  const toggleStatusFilter = (key) => {
    setStatusFilter((prev) => (prev === key ? '' : key));
  };

  const kpiCards = [
    { key: 'DUE_TODAY', label: 'Due Today', value: summary.dueToday, color: '#d97706', bg: '#fffbeb', icon: Clock },
    { key: 'UPCOMING', label: 'Upcoming', value: summary.upcoming, color: '#2563eb', bg: '#eff6ff', icon: CalendarClock },
    { key: 'COMPLETED', label: 'Completed', value: summary.completed, color: '#16a34a', bg: '#f0fdf4', icon: CheckCircle2 },
    { key: 'OVERDUE', label: 'Overdue', value: summary.overdue, color: '#dc2626', bg: '#fef2f2', icon: AlertTriangle },
    { key: 'INACTIVE', label: 'Inactive', value: summary.inactive, color: '#64748b', bg: '#f8fafc', icon: PauseCircle },
  ];

  const availablePlots = filters.plots.filter((p) => !areaFilter || p.area === areaFilter);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Harvesting Schedule"
        subtitle={`Follows System Settings periods — ${patthyLabel}: ${cycleDays} days · ${theppamLabel}: ${gypsumCycleDays} days.`}
        actions={
          <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
            {canConfig && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setConfigModalOpen(true)}>
                <Settings2 size={14} /> {patthyLabel}: {cycleDays}d · {theppamLabel}: {gypsumCycleDays}d
              </button>
            )}
            {canConfig && (
              <button type="button" className="btn btn-outline btn-sm" onClick={openHeapPhotosModal}>
                <Camera size={14} /> Heap Photos
              </button>
            )}
            {!isReadOnlyViewer && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => openEntryModal(null)}>
                <Plus size={14} /> Record Harvest
              </button>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={loadSchedule} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        }
      />

      {/* Status KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        {kpiCards.map((c) => {
          const Icon = c.icon;
          const active = statusFilter === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => toggleStatusFilter(c.key)}
              className="card"
              style={{
                padding: '12px 14px',
                textAlign: 'left',
                cursor: 'pointer',
                background: active ? c.bg : '#fff',
                border: `1.5px solid ${active ? c.color : 'var(--color-border)'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>{c.label}</div>
                <div style={{ fontSize: 24, fontWeight: 800, color: c.color, marginTop: 2 }}>{c.value}</div>
              </div>
              <Icon size={22} color={c.color} />
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div className="card" style={{ padding: '12px 14px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Area</label>
            <select className="form-control" value={areaFilter} onChange={(e) => { setAreaFilter(e.target.value); setPlotFilter(''); }}>
              <option value="">All Areas</option>
              {filters.areas.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Section / Plot</label>
            <select className="form-control" value={plotFilter} onChange={(e) => setPlotFilter(e.target.value)}>
              <option value="">All Sections</option>
              {availablePlots.map((p) => <option key={p.plotId} value={p.plotId}>{p.area} — {p.plotName}</option>)}
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Pathi / Theppam</label>
            <select className="form-control" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              <option value="">All</option>
              <option value="PATTHY">PATTHY</option>
              <option value="THEPPAM">THEPPAM</option>
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Status</label>
            <select className="form-control" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="DUE_TODAY">Due Today</option>
              <option value="UPCOMING">Upcoming</option>
              <option value="COMPLETED">Completed</option>
              <option value="OVERDUE">Overdue</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Search Pan</label>
            <input
              type="text"
              className="form-control"
              placeholder="Area, plot, pan no..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* ── Virtual Grid (Same as Daily Pan Report) ── */}
      <div className="space-y-4">
          {loading ? (
            <div className="state-box">Loading harvesting virtual grid...</div>
          ) : gridAreas.length === 0 ? (
            <div className="state-box">No pans match the selected filters.</div>
          ) : (
            <>
              {/* 1. Areas Selector Strip */}
              <div className="card">
                <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <span className="card-title"><MapPin size={15} /> All Areas ({gridAreas.length})</span>
                  <div className="plot-legend-strip">
                    <span className="plot-legend-item is-green"><i /> Completed</span>
                    <span className="plot-legend-item is-yellow"><i /> Due Today</span>
                    <span className="plot-legend-item is-red"><i /> Overdue</span>
                  </div>
                </div>
                <div className="card-body">
                  <div className="dash-area-grid">
                    {gridAreas.map((a) => {
                      const isActive = activeGridAreaObj?.area === a.area;
                      const healthClass = a.overdue > 0 ? 'plot-red' : a.dueToday > 0 ? 'plot-yellow' : 'plot-green';
                      return (
                        <button
                          key={a.area}
                          type="button"
                          className={`dash-area-tile ${healthClass} ${isActive ? 'is-active' : ''}`}
                          onClick={() => {
                            setSelectedGridArea(a.area);
                            setSelectedGridPlotKey(a.plots[0]?.key || '');
                          }}
                        >
                          <div className="dash-area-tile-top">
                            <span className="dash-area-name">{a.area}</span>
                            <span className="dash-area-badge">{a.plots.length} Plots</span>
                          </div>
                          <div className="dash-area-meta">
                            {a.totalPans} pans · Due: {a.dueToday} · Overdue: {a.overdue}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 2. Selected Area Plots Card */}
              {activeGridAreaObj && (
                <div className="card">
                  <div className="card-header">
                    <span className="card-title">
                      <MapPin size={15} /> {activeGridAreaObj.area} — Plots ({activeGridAreaObj.plots.length})
                    </span>
                  </div>
                  <div className="card-body">
                    <div className="dash-plot-grid">
                      {activeGridAreaObj.plots.map((pl) => {
                        const isPlotSelected = activeGridPlotObj?.key === pl.key;
                        const statusClass = pl.overdue > 0 ? 'plot-red' : pl.dueToday > 0 ? 'plot-yellow' : 'plot-green';
                        return (
                          <button
                            key={pl.key}
                            type="button"
                            className={`dash-plot-tile ${statusClass} ${isPlotSelected ? 'is-active' : ''}`}
                            onClick={() => setSelectedGridPlotKey(pl.key)}
                          >
                            <div className="dash-area-tile-top">
                              <span className="dash-plot-name">{pl.section}</span>
                              <span className={`plot-status-pill ${statusClass}`}>
                                {pl.overdue > 0 ? `${pl.overdue} Overdue` : pl.dueToday > 0 ? `${pl.dueToday} Due` : 'OK'}
                              </span>
                            </div>
                            <div className="plot-status-reason">
                              {pl.pans.length} pans · Done: {pl.completed} · Upcoming: {pl.upcoming}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* 3. Selected Plot Animated Saltpan Virtual Grid */}
              {activeGridPlotObj && (() => {
                const theppamPans = sortAscending(activeGridPlotObj.pans.filter((p) => String(p.pathi || '').toUpperCase() === 'THEPPAM'));
                const patthyPans = sortAscending(activeGridPlotObj.pans.filter((p) => String(p.pathi || '').toUpperCase() !== 'THEPPAM'));
                const tRows = Math.ceil(theppamPans.length / 4);
                const pRows = Math.ceil(patthyPans.length / 4);
                const totalRows = Math.max(1, tRows * 2 + pRows);
                const targetPx = Math.max(36, Math.min(46, Math.floor(480 / totalRows)));

                const renderHarvestCell = (pan, idx, isPatthy) => {
                  const shortCode = isPatthy ? `P${idx + 1}` : `T${idx + 1}`;
                  const meta = STATUS_META[pan.status] || STATUS_META.UPCOMING;
                  const cellClass = pan.status === 'OVERDUE'
                    ? 'vp-cell-invalid'
                    : pan.status === 'COMPLETED'
                      ? 'vp-cell-completed'
                      : (!isPatthy ? 'vp-cell-theppam' : 'vp-cell-patthy');
                  const customStyle = pan.status === 'DUE_TODAY'
                    ? { background: '#fef3c7', borderColor: '#f59e0b', color: '#92400e' }
                    : pan.status === 'INACTIVE'
                      ? { background: '#f1f5f9', borderColor: '#cbd5e1', color: '#64748b', opacity: 0.72 }
                      : pan.status === 'OVERDUE'
                        ? { background: '#fee2e2', borderColor: '#ef4444', color: '#991b1b' }
                        : pan.status === 'COMPLETED'
                          ? { background: '#dcfce7', borderColor: '#22c55e', color: '#166534' }
                          : undefined;

                  return (
                    <button
                      key={pan.saltpanId}
                      type="button"
                      disabled={!pan.isActive}
                      className={`vp-cell ${!isPatthy ? 'is-theppam ' : 'is-patthy '}${cellClass}`}
                      style={customStyle}
                      onClick={() => pan.isActive && openEntryModal(pan)}
                      title={`${pan.area} · ${pan.section} · ${pan.panNumber} (${meta.label}) | Last: ${pan.lastHarvestDate ? formatDate(pan.lastHarvestDate) : '—'} | Next Due: ${pan.nextDueDate ? formatDate(pan.nextDueDate) : '—'}`}
                    >
                      <span className="vp-cell-code">
                        {shortCode}
                        {pan.status === 'COMPLETED' && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: 19,
                              height: 19,
                              borderRadius: '50%',
                              background: '#16a34a',
                              color: '#ffffff',
                              fontSize: 12,
                              fontWeight: 900,
                              marginLeft: 5,
                              lineHeight: 1,
                              boxShadow: '0 1px 3px rgba(22,163,74,0.45)',
                            }}
                          >
                            ✓
                          </span>
                        )}
                      </span>
                      <span style={{ fontSize: 9.5, fontWeight: 700, opacity: 0.85, lineHeight: 1.1 }}>
                        {pan.nextDueDate ? formatDate(pan.nextDueDate) : meta.label}
                      </span>
                    </button>
                  );
                };

                return (
                  <div className="card">
                    <div className="card-header">
                      <div>
                        <span className="card-title">
                          <Grid size={15} /> {activeGridPlotObj.area} — {activeGridPlotObj.section} (Harvesting Virtual Grid)
                        </span>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                          Click any active {theppamLabel} (T) or {patthyLabel} (P) cell to record harvesting and schedule the next cycle ({patthyLabel}: {cycleDays}d / {theppamLabel}: {gypsumCycleDays}d).
                        </div>
                      </div>
                    </div>

                    <div className="card-body">
                      <div className="vp-top-meta">
                        <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                          {theppamPans.length > 0 && (
                            <span className="vp-meta-tag is-theppam">{theppamLabel.toUpperCase()}: T1–T{theppamPans.length}</span>
                          )}
                          {patthyPans.length > 0 && (
                            <span className="vp-meta-tag is-patthy">{patthyLabel.toUpperCase()}: P1–P{patthyPans.length}</span>
                          )}
                        </div>
                        <div className="area-legend-inline" style={{ flexWrap: 'wrap', gap: 10 }}>
                          <span style={{ color: '#92400e', fontWeight: 600, fontSize: 11.5 }}>● Due Today</span>
                          <span style={{ color: '#991b1b', fontWeight: 600, fontSize: 11.5 }}>● Overdue</span>
                          <span style={{ color: '#166534', fontWeight: 600, fontSize: 11.5 }}>● Completed (✓)</span>
                          <span style={{ color: '#1e40af', fontWeight: 600, fontSize: 11.5 }}>● Upcoming</span>
                          <span style={{ color: '#64748b', fontWeight: 600, fontSize: 11.5 }}>● Inactive</span>
                        </div>
                      </div>

                      <div
                        className="vp-basin"
                        style={{
                          '--vp-cell-h': `${targetPx}px`,
                          '--vp-cell-font': '12px',
                        }}
                      >
                        {theppamPans.length > 0 && (
                          <div className="vp-zone vp-zone-theppam">
                            <div className="vp-grid-4">
                              {theppamPans.map((pan, i) => renderHarvestCell(pan, i, false))}
                              {Array.from({ length: (4 - (theppamPans.length % 4)) % 4 }).map((_, idx) => (
                                <div key={`t-pad-${idx}`} className="vp-cell vp-cell-empty is-theppam">✕</div>
                              ))}
                            </div>
                          </div>
                        )}

                        {patthyPans.length > 0 && (
                          <div className={`vp-zone vp-zone-patthy ${theppamPans.length > 0 ? 'has-merged-seam' : ''}`}>
                            <div className="vp-grid-4">
                              {patthyPans.map((pan, i) => renderHarvestCell(pan, i, true))}
                              {Array.from({ length: (4 - (patthyPans.length % 4)) % 4 }).map((_, idx) => (
                                <div key={`p-pad-${idx}`} className="vp-cell vp-cell-empty is-patthy">✕</div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </div>

      {/* ── Supervisor Entry Modal / Read-Only History Modal (MD & Manager) ── */}
      <Modal
        isOpen={entryModalOpen}
        onClose={() => setEntryModalOpen(false)}
        title={isReadOnlyViewer
          ? `Harvesting History — ${selectedPan?.panNumber || ''}`
          : 'Record Salt Harvesting Entry'}
        wide
      >
        {isReadOnlyViewer ? (
          <div className="space-y-4">
            {selectedPan && (
              <div
                style={{
                  padding: '12px 16px',
                  borderRadius: 8,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  fontSize: 13,
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '10px 24px',
                  lineHeight: 1.5,
                }}
              >
                <span>Area: <strong>{selectedPan.area}</strong></span>
                <span>Section: <strong>{selectedPan.section}</strong></span>
                <span>Pan: <strong>{selectedPan.pathi}</strong></span>
                <span>Pan No: <strong>{selectedPan.panNumber}</strong></span>
                <span>Last Harvest: <strong>{selectedPan.lastHarvestDate ? formatDate(selectedPan.lastHarvestDate) : 'None'}</strong></span>
                <span>Next Due: <strong>{selectedPan.nextDueDate ? formatDate(selectedPan.nextDueDate) : 'Unscheduled'}</strong></span>
                <span>
                  GPS:{' '}
                  {selectedPan.latitude != null && selectedPan.longitude != null ? (
                    <a
                      href={`https://www.google.com/maps?q=${selectedPan.latitude},${selectedPan.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: '#0369a1', fontWeight: 700 }}
                    >
                      {selectedPan.latitude.toFixed(5)}, {selectedPan.longitude.toFixed(5)}
                    </a>
                  ) : (
                    <strong>Not registered in Daily Pan Report</strong>
                  )}
                </span>
              </div>
            )}

            {loadingPanHistory ? (
              <div className="state-box-sm">Loading harvesting history...</div>
            ) : panHistory.length === 0 ? (
              <div className="state-box-sm">No harvesting entries recorded for this pan yet.</div>
            ) : (
              <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px', textAlign: 'left', whiteSpace: 'nowrap' }}>Harvest Date</th>
                      <th style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>Cycle #</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', whiteSpace: 'nowrap' }}>Qty (MT)</th>
                      <th style={{ padding: '12px 16px', textAlign: 'left', whiteSpace: 'nowrap' }}>Supervisor</th>
                      <th style={{ padding: '12px 16px', textAlign: 'left', whiteSpace: 'nowrap' }}>Heap Photo</th>
                      <th style={{ padding: '12px 16px', textAlign: 'left', whiteSpace: 'nowrap' }}>GPS</th>
                      <th style={{ padding: '12px 16px', textAlign: 'left', minWidth: 160 }}>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {panHistory.map((h) => (
                      <tr key={h.HarvestCycleId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}><strong>{formatDate(h.ActualHarvestDate)}</strong></td>
                        <td style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>{h.CycleNumber}</td>
                        <td style={{ padding: '12px 16px', textAlign: 'right', color: '#0f766e', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {Number(h.HarvestedQuantityMT || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })}
                        </td>
                        <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>{h.SupervisorName || '—'}</td>
                        <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                          {h.HeapPhotoUrl ? (
                            <a href={resolveAssetUrl(h.HeapPhotoUrl)} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600 }}>
                              <img src={resolveAssetUrl(h.HeapPhotoUrl)} alt="Heap" style={{ width: 42, height: 42, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} />
                              <span>View</span>
                            </a>
                          ) : '—'}
                        </td>
                        <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                          {h.Latitude != null && h.Longitude != null ? (
                            <a
                              href={`https://www.google.com/maps?q=${h.Latitude},${h.Longitude}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: '#0369a1', fontWeight: 600, fontSize: 12 }}
                            >
                              {Number(h.Latitude).toFixed(5)}, {Number(h.Longitude).toFixed(5)}
                            </a>
                          ) : '—'}
                        </td>
                        <td style={{ padding: '12px 16px', lineHeight: 1.4 }}>{h.Remarks || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setEntryModalOpen(false)}>Close</button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSaveEntry}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label className="form-label">Pan Details *</label>
              <select
                className="form-control"
                required
                value={entryForm.saltpanId}
                onChange={(e) => {
                  const id = e.target.value;
                  const found = rows.find((x) => String(x.saltpanId) === String(id)) || null;
                  setSelectedPan(found);
                  setEntryForm({ ...entryForm, saltpanId: id });
                }}
              >
                <option value="">-- Select Active Pan --</option>
                {rows.filter((r) => r.isActive).map((r) => (
                  <option key={r.saltpanId} value={r.saltpanId}>
                    {r.area} / {r.section} / {r.pathi} — {r.panNumber} ({STATUS_META[r.status]?.label || r.status})
                  </option>
                ))}
              </select>
            </div>

            {selectedPan && (
              <div style={{ gridColumn: '1 / -1', padding: '8px 12px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12.5, display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                <span>Area: <strong>{selectedPan.area}</strong></span>
                <span>Section: <strong>{selectedPan.section}</strong></span>
                <span>Pathi: <strong>{selectedPan.pathi}</strong></span>
                <span>Last Harvest: <strong>{selectedPan.lastHarvestDate ? formatDate(selectedPan.lastHarvestDate) : 'None'}</strong></span>
                <span>Next Due: <strong>{selectedPan.nextDueDate ? formatDate(selectedPan.nextDueDate) : 'Unscheduled'}</strong></span>
                <span>
                  GPS:{' '}
                  <strong>
                    {selectedPan.latitude != null && selectedPan.longitude != null
                      ? `${selectedPan.latitude.toFixed(5)}, ${selectedPan.longitude.toFixed(5)}`
                      : 'Not registered in Daily Pan Report'}
                  </strong>
                </span>
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Harvesting Date *</label>
              <input
                type="date"
                className="form-control"
                required
                value={entryForm.actualHarvestDate}
                onChange={(e) => setEntryForm({ ...entryForm, actualHarvestDate: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Harvested Quantity (MT) *</label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                className="form-control"
                required
                placeholder="e.g. 12.50"
                value={entryForm.harvestedQuantityMT}
                onChange={(e) => setEntryForm({ ...entryForm, harvestedQuantityMT: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Supervisor *</label>
              {canConfig && supervisors.length > 0 ? (
                <select
                  className="form-control"
                  value={entryForm.supervisorId}
                  onChange={(e) => setEntryForm({ ...entryForm, supervisorId: e.target.value })}
                >
                  {supervisors.map((u) => (
                    <option key={u.UserId} value={u.UserId}>
                      {u.FullName} ({u.RoleName || u.role})
                    </option>
                  ))}
                </select>
              ) : (
                <input type="text" className="form-control" readOnly value={user?.fullName || ''} style={{ background: '#f8fafc' }} />
              )}
            </div>

            <div className="form-group">
              <label className="form-label">Heap Photo (Camera Only)</label>
              <div className="flex-gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={uploadingHeapPhoto}
                  onClick={() => setHeapCameraOpen(true)}
                >
                  <Camera size={14} /> {uploadingHeapPhoto ? 'Saving...' : 'Open Camera'}
                </button>
                {entryForm.heapPhotoUrl && (
                  <a href={resolveAssetUrl(entryForm.heapPhotoUrl)} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <img src={resolveAssetUrl(entryForm.heapPhotoUrl)} alt="Heap" style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                    <span>View</span>
                  </a>
                )}
              </div>
            </div>

            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label className="form-label">Remarks (Optional)</label>
              <input
                type="text"
                className="form-control"
                placeholder="Harvest quality, weather, or operator notes"
                value={entryForm.remarks}
                onChange={(e) => setEntryForm({ ...entryForm, remarks: e.target.value })}
              />
            </div>
          </div>

          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setEntryModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingEntry}>
              <CheckCircle2 size={14} /> {savingEntry ? 'Saving Harvest...' : 'Save Harvest & Schedule Next Cycle'}
            </button>
          </div>
        </form>
        )}
      </Modal>

      {/* ── Cycle Interval Configuration Modal ── */}
      <Modal
        isOpen={configModalOpen}
        onClose={() => setConfigModalOpen(false)}
        title="Harvesting Schedule Periods (System Settings)"
        narrow
      >
        <form onSubmit={handleSaveConfig} className="space-y-3">
          <div className="form-group">
            <label className="form-label">{patthyLabel} Salt Harvesting Period (Days) *</label>
            <input
              type="number"
              min="1"
              max="3650"
              required
              className="form-control"
              value={configDays}
              onChange={(e) => setConfigDays(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label">{theppamLabel} Gypsum Harvesting Period (Days) *</label>
            <input
              type="number"
              min="1"
              max="3650"
              required
              className="form-control"
              value={configGypsumDays}
              onChange={(e) => setConfigGypsumDays(e.target.value)}
            />
          </div>
          <small className="text-muted" style={{ display: 'block' }}>
            Synced with System Settings. Next due dates for all active {patthyLabel} and {theppamLabel} pans are recalculated automatically.
          </small>
          <div className="flex-gap mt-4" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" onClick={() => setConfigModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingConfig}>
              {savingConfig ? 'Updating...' : 'Save Periods'}
            </button>
          </div>
        </form>
      </Modal>
      <CameraCaptureModal
        isOpen={heapCameraOpen}
        onClose={() => setHeapCameraOpen(false)}
        onCapture={handleHeapPhotoUpload}
        title="Capture Heap Photo"
      />

      {/* Heap Photos Viewer Modal (MD & Manager) */}
      <Modal
        isOpen={heapPhotosModalOpen}
        onClose={() => setHeapPhotosModalOpen(false)}
        title="Heap Camera Photos (S3: heap/)"
        wide
      >
        {loadingHeapPhotos ? (
          <div className="state-box-sm">Loading heap photos...</div>
        ) : heapPhotos.length === 0 ? (
          <div className="state-box-sm">No heap camera photos recorded yet.</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
            {heapPhotos.map((hp) => (
              <div key={hp.HarvestCycleId} style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
                <a href={resolveAssetUrl(hp.HeapPhotoUrl)} target="_blank" rel="noreferrer">
                  <img
                    src={resolveAssetUrl(hp.HeapPhotoUrl)}
                    alt={`Heap ${hp.PanNumber}`}
                    style={{ width: '100%', height: 150, objectFit: 'cover', display: 'block' }}
                  />
                </a>
                <div style={{ padding: 10, fontSize: 12 }}>
                  <div style={{ fontWeight: 700, color: '#0f2942' }}>{hp.Area} — {hp.Section}</div>
                  <div>{hp.PanNumber} ({hp.Pathi}) · <strong>{hp.HarvestedQuantityMT} MT</strong></div>
                  <div style={{ color: '#64748b', marginTop: 2 }}>
                    {formatDate(hp.ActualHarvestDate)} · {hp.SupervisorName || '—'}
                  </div>
                  {hp.Latitude != null && hp.Longitude != null && (
                    <a
                      href={`https://www.google.com/maps?q=${hp.Latitude},${hp.Longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginTop: 4, color: '#0369a1', fontWeight: 600 }}
                    >
                      <MapPin size={11} /> {Number(hp.Latitude).toFixed(5)}, {Number(hp.Longitude).toFixed(5)}
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
