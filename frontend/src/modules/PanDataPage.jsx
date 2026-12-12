import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Grid, Layers, MapPin, Plus, Ruler, Trash2 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';

export default function PanDataPage() {
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER' || user?.role === 'ADMIN';
  const isSupervisor = user?.role === 'SUPERVISOR';
  const { toast } = useToast();
  const toastRef = useRef(toast);
  useEffect(() => { toastRef.current = toast; }, [toast]);

  const [plots, setPlots] = useState([]);
  const [plotPansMap, setPlotPansMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Manager: Add New Area -> Plot Count -> Plot Patthy/Theppam rows
  const [showAreaBox, setShowAreaBox] = useState(false);
  const [newAreaName, setNewAreaName] = useState('');
  const [activeAreaForSetup, setActiveAreaForSetup] = useState('');
  const [plotCount, setPlotCount] = useState(1);
  const [plotRows, setPlotRows] = useState([{ plotName: '', patthyCount: '', theppamCount: '', theppamGroupCode: '' }]);

  // Visual Grid filter & selected tile popup (all roles)
  const [selectedAreaView, setSelectedAreaView] = useState('');
  const [selectedPan, setSelectedPan] = useState(null);
  const [panRecords, setPanRecords] = useState([]);
  const [recordsLoading, setRecordsLoading] = useState(false);

  // Manager dimension & lines form
  const [dimForm, setDimForm] = useState({ panWidthM: '', panHeightM: '', verticalLines: '', horizontalLines: '', applyToPlot: false });

  // Supervisor entry form inside tile popup
  const [supForm, setSupForm] = useState({
    entryDate: new Date().toISOString().slice(0, 10),
    panWidthM: '',
    panHeightM: '',
    completedVerticalLines: '',
    completedHorizontalLines: '',
    harvestedSaltMT: '',
    currentDegree: '',
    temperatureC: '',
    densityPhotoUrl: '',
    temperaturePhotoUrl: '',
    remarks: '',
  });

  const [deleteTarget, setDeleteTarget] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/location-plots/pan-data?includePans=1');
      const list = res.data.data || [];
      setPlots(list);
      const map = {};
      for (const pl of list) {
        map[pl.PlotId] = pl.pans || [];
      }
      setPlotPansMap(map);
      setSelectedAreaView((prev) => {
        if (prev) return prev;
        const firstArea = list.find((p) => p.LocationCode)?.LocationCode;
        return firstArea || '';
      });
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const handlePlotCountChange = (val) => {
    const n = Math.max(1, Math.min(30, Number(val) || 1));
    setPlotCount(n);
    setPlotRows((prev) => {
      const next = [...prev];
      while (next.length < n) next.push({ plotName: '', patthyCount: '', theppamCount: '', theppamGroupCode: '' });
      return next.slice(0, n);
    });
  };

  const handleStartAreaSetup = (e) => {
    e.preventDefault();
    const clean = newAreaName.trim();
    if (!clean) return;
    setActiveAreaForSetup(clean);
    setShowAreaBox(false);
    setNewAreaName('');
    setPlotCount(1);
    setPlotRows([{ plotName: '', patthyCount: '', theppamCount: '', theppamGroupCode: '' }]);
  };

  const handleConfirmPlots = async (e) => {
    e.preventDefault();
    if (!activeAreaForSetup) return;
    setSaving(true);
    try {
      for (const row of plotRows) {
        if (!row.plotName.trim()) continue;
        await axiosClient.post('/location-plots/pan-data', {
          locationCode: activeAreaForSetup,
          plotName: row.plotName.trim(),
          patthyCount: Number(row.patthyCount || 0),
          theppamCount: row.theppamCount === '' ? 0 : Number(row.theppamCount),
          theppamGroupCode: row.theppamGroupCode.trim() || null,
          areaType: Number(row.theppamCount || 0) > 0 ? 'PATTHY_AND_THEPPAM' : 'PATTHY_ONLY',
          generateIndividualPans: true,
        });
      }
      toastRef.current.success(`Area "${activeAreaForSetup}" & visual pan grid created!`);
      setSelectedAreaView(activeAreaForSetup);
      setActiveAreaForSetup('');
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const openPanPopup = async (pan) => {
    setSelectedPan(pan);
    setDimForm({
      panWidthM: pan.PanWidthM ?? '',
      panHeightM: pan.PanHeightM ?? '',
      verticalLines: pan.VerticalLines ?? '',
      horizontalLines: pan.HorizontalLines ?? '',
      applyToPlot: false,
    });
    setSupForm({
      entryDate: new Date().toISOString().slice(0, 10),
      panWidthM: pan.SupWidthM ?? '',
      panHeightM: pan.SupHeightM ?? '',
      completedVerticalLines: pan.SupVertLines ?? '',
      completedHorizontalLines: pan.SupHorizLines ?? '',
      harvestedSaltMT: pan.LatestSaltMT ?? '',
      currentDegree: pan.LatestDensity ?? '',
      temperatureC: pan.LatestTemp ?? '',
      densityPhotoUrl: '',
      temperaturePhotoUrl: '',
      remarks: '',
    });
    setRecordsLoading(true);
    try {
      const r = await axiosClient.get(`/location-plots/pan-records/${pan.SaltpanId}`);
      setPanRecords(r.data?.data?.records || []);
    } catch (_) {
      setPanRecords([]);
    } finally {
      setRecordsLoading(false);
    }
  };

  const handleSaveDimensions = async (e) => {
    e.preventDefault();
    if (!selectedPan || !isManager) return;
    setSaving(true);
    try {
      await axiosClient.put(`/location-plots/pan-dimensions/${selectedPan.SaltpanId}`, {
        panWidthM: Number(dimForm.panWidthM),
        panHeightM: Number(dimForm.panHeightM),
        verticalLines: dimForm.verticalLines === '' ? null : Number(dimForm.verticalLines),
        horizontalLines: dimForm.horizontalLines === '' ? null : Number(dimForm.horizontalLines),
        applyToPlot: dimForm.applyToPlot,
      });
      toastRef.current.success('Manager dimensions & line counts saved');
      setSelectedPan(null);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSupervisorEntry = async (e) => {
    e.preventDefault();
    if (!selectedPan || !isSupervisor) return;
    setSaving(true);
    try {
      const res = await axiosClient.post('/pan-operations/entries', {
        entries: [{
          saltpanId: selectedPan.SaltpanId,
          entryDate: supForm.entryDate,
          panCategory: selectedPan.PanCategory || 'PATTHY',
          panWidthM: supForm.panWidthM === '' ? null : Number(supForm.panWidthM),
          panHeightM: supForm.panHeightM === '' ? null : Number(supForm.panHeightM),
          completedVerticalLines: supForm.completedVerticalLines === '' ? null : Number(supForm.completedVerticalLines),
          completedHorizontalLines: supForm.completedHorizontalLines === '' ? null : Number(supForm.completedHorizontalLines),
          harvestedSaltMT: supForm.harvestedSaltMT === '' ? null : Number(supForm.harvestedSaltMT),
          currentDegree: supForm.currentDegree === '' ? null : Number(supForm.currentDegree),
          brineDensity: supForm.currentDegree === '' ? null : Number(supForm.currentDegree),
          temperatureC: supForm.temperatureC === '' ? null : Number(supForm.temperatureC),
          densityPhotoUrl: supForm.densityPhotoUrl || null,
          temperaturePhotoUrl: supForm.temperaturePhotoUrl || null,
          photoUrls: [supForm.densityPhotoUrl, supForm.temperaturePhotoUrl].filter(Boolean),
          remarks: supForm.remarks || null,
        }],
      });
      const vStatus = res.data?.data?.[0]?.validationStatus;
      if (vStatus && vStatus !== 'NORMAL' && vStatus !== 'WITHIN RANGE') {
        toastRef.current.error(`Entry saved with status "${vStatus}" — Alert sent to Manager, MD & PA!`);
      } else {
        toastRef.current.success('Supervisor pan entry saved!');
      }
      setSelectedPan(null);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoUpload = async (file, field) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('photo', file);
    try {
      const up = await axiosClient.post('/pan-operations/upload-photo', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSupForm((f) => ({ ...f, [field]: up.data?.data?.url || '' }));
      toastRef.current.success('Photo uploaded');
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    }
  };

  const handleDeletePlot = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await axiosClient.delete(`/location-plots/pan-data/${deleteTarget.PlotId}`);
      toastRef.current.success('Plot removed');
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const areas = [...new Set(plots.map((p) => p.LocationCode).filter(Boolean))];
  const visiblePlots = plots.filter((p) => !selectedAreaView || selectedAreaView === '__ALL__' || p.LocationCode === selectedAreaView);

  const renderTile = (pan, idx, isPatthy) => {
    const hasDim = pan.PanWidthM && pan.PanHeightM;
    const hasEntry = Boolean(pan.LatestEntryId);
    const isAlert = pan.LatestValidationStatus && !['NORMAL', 'WITHIN RANGE', 'APPROVED'].includes(pan.LatestValidationStatus);
    const isAchieved = hasEntry && !isAlert;
    return (
      <button
        key={pan.SaltpanId}
        type="button"
        onClick={() => openPanPopup(pan)}
        style={{
          textAlign: 'left',
          padding: '10px 12px',
          borderRadius: 10,
          border: isAlert
            ? '2px solid #dc2626'
            : isAchieved
              ? '2px solid #059669'
              : hasDim
                ? `1.5px solid ${isPatthy ? '#d97706' : '#0d9488'}`
                : `1.5px dashed ${isPatthy ? '#fbbf24' : '#5eead4'}`,
          background: isAlert ? '#fef2f2' : isAchieved ? '#ecfdf5' : hasDim ? (isPatthy ? '#fffbeb' : '#f0fdfa') : '#ffffff',
          cursor: 'pointer',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: isPatthy ? '#92400e' : '#115e59' }}>
            {isPatthy ? `Patthy #${idx + 1}` : `Theppam #${idx + 1}`}
          </span>
          {hasEntry && (
            <span
              style={{
                fontSize: 9,
                fontWeight: 800,
                padding: '2px 6px',
                borderRadius: 999,
                background: isAlert ? '#dc2626' : '#059669',
                color: '#ffffff',
              }}
            >
              {isAlert ? 'NOT ACHIEVED' : 'ACHIEVED'}
            </span>
          )}
        </div>
        <div style={{ fontSize: 10, color: '#64748b', marginBottom: 4 }}>{pan.PanNumber}</div>
        {hasDim ? (
          <div style={{ fontSize: 11, fontWeight: 700, color: '#0f172a' }}>
            Target: {pan.PanWidthM}×{pan.PanHeightM}m
            {(pan.VerticalLines != null || pan.HorizontalLines != null) && (
              <div style={{ fontSize: 10, color: '#475569' }}>V:{pan.VerticalLines ?? '-'} H:{pan.HorizontalLines ?? '-'}</div>
            )}
          </div>
        ) : (
          <div style={{ fontSize: 10, color: '#94a3b8' }}>Target not set</div>
        )}
        {hasEntry && (
          <div style={{ marginTop: 4, paddingTop: 4, borderTop: '1px dashed #cbd5e1', fontSize: 10 }}>
            <div style={{ fontWeight: 700, color: isAlert ? '#dc2626' : '#059669' }}>
              {pan.LatestDensity ?? '-'}°Bé · {pan.LatestTemp ?? '-'}°C · {pan.LatestSaltMT ?? 0} MT
            </div>
            <div style={{ color: isAlert ? '#b91c1c' : '#047857', fontWeight: 700 }}>
              {isAlert ? `RED: ${pan.LatestValidationStatus}` : `GREEN: ${pan.LatestValidationStatus}`}
            </div>
          </div>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Pan Data — Visual Area, Plot & Grid Builder"
        subtitle={isManager
          ? 'Manager: Add Areas/Plots and click any pan tile to configure Width, Height, Vertical & Horizontal line counts.'
          : isSupervisor
            ? 'Supervisor: Click any assigned pan tile to enter Width, Height, V/H Lines, Salt, Density & Temp (with Photo Evidence).'
            : 'View-only (MD & PA): Click any pan tile to inspect Manager targets, Supervisor entries, and photo evidence.'}
        actions={isManager && (
          <div className="flex-gap">
            <button type="button" className="btn btn-primary" onClick={() => setShowAreaBox((v) => !v)}>
              <Plus size={15} /> Add New Area
            </button>
            {plots.length > 0 && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  if (!window.confirm('Delete ALL pan data?')) return;
                  try {
                    await axiosClient.delete('/location-plots/pan-data-all');
                    toastRef.current.success('All pan data deleted');
                    await loadData();
                  } catch (err) {
                    toastRef.current.error(getErrorMessage(err));
                  }
                }}
              >
                <Trash2 size={15} /> Delete All
              </button>
            )}
          </div>
        )}
      />

      {isManager && showAreaBox && (
        <form onSubmit={handleStartAreaSetup} className="card" style={{ padding: 16, borderLeft: '4px solid #0d9488' }}>
          <div className="flex-gap" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div className="form-group" style={{ flex: 1, minWidth: 240 }}>
              <label className="form-label">Enter New Area Name *</label>
              <input className="form-control" autoFocus required placeholder="e.g. TSM-1, TSM-2, SBM-1, KKS" value={newAreaName} onChange={(e) => setNewAreaName(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-teal">Next: Add Plots</button>
            <button type="button" className="btn btn-outline" onClick={() => setShowAreaBox(false)}>Cancel</button>
          </div>
        </form>
      )}

      {isManager && activeAreaForSetup && (
        <form onSubmit={handleConfirmPlots} className="card" style={{ padding: 20, border: '2px solid #0d9488' }}>
          <div className="flex-gap" style={{ justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                <MapPin size={16} style={{ display: 'inline', marginRight: 6 }} />
                Area: {activeAreaForSetup} — Plot Setup
              </h3>
              <p className="text-muted" style={{ fontSize: 12, margin: 0 }}>Specify how many plots and enter Patthy &amp; Theppam counts.</p>
            </div>
            <div className="form-group" style={{ width: 180 }}>
              <label className="form-label">How many plots?</label>
              <input type="number" min="1" max="30" className="form-control" value={plotCount} onChange={(e) => handlePlotCountChange(e.target.value)} />
            </div>
          </div>

          <div className="table-wrap mb-4">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Plot Name *</th>
                  <th>No. of Patthy *</th>
                  <th>No. of Theppam</th>
                  <th>Shared Theppam Group (Optional)</th>
                </tr>
              </thead>
              <tbody>
                {plotRows.map((row, idx) => (
                  <tr key={idx}>
                    <td>{idx + 1}</td>
                    <td><input className="form-control" required placeholder={`Plot ${idx + 1}`} value={row.plotName} onChange={(e) => { const c = [...plotRows]; c[idx].plotName = e.target.value; setPlotRows(c); }} /></td>
                    <td><input type="number" min="0" className="form-control" required placeholder="29" value={row.patthyCount} onChange={(e) => { const c = [...plotRows]; c[idx].patthyCount = e.target.value; setPlotRows(c); }} /></td>
                    <td><input type="number" min="0" className="form-control" placeholder="24" value={row.theppamCount} onChange={(e) => { const c = [...plotRows]; c[idx].theppamCount = e.target.value; setPlotRows(c); }} /></td>
                    <td><input className="form-control" placeholder="TSM2-AB" value={row.theppamGroupCode} onChange={(e) => { const c = [...plotRows]; c[idx].theppamGroupCode = e.target.value; setPlotRows(c); }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setActiveAreaForSetup('')}>Cancel</button>
            <button type="submit" className="btn btn-teal" disabled={saving}>
              <Check size={15} /> {saving ? 'Generating Grid...' : 'Confirm & Show Visual Grid'}
            </button>
          </div>
        </form>
      )}

      {areas.length > 0 && (
        <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
          {areas.map((a) => (
            <button key={a} type="button" className={`btn btn-sm ${selectedAreaView === a ? 'btn-primary' : 'btn-outline'}`} onClick={() => setSelectedAreaView(a)}>
              {a}
            </button>
          ))}
          <button type="button" className={`btn btn-sm ${selectedAreaView === '__ALL__' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setSelectedAreaView('__ALL__')}>
            All Areas ({plots.length} Plots)
          </button>
        </div>
      )}

      {loading ? (
        <div className="card" style={{ padding: 32, textAlign: 'center' }}>Loading visual pan grids...</div>
      ) : visiblePlots.length === 0 ? (
        <div className="card" style={{ padding: 36, textAlign: 'center', color: '#64748b' }}>
          <Grid size={36} style={{ margin: '0 auto 10px', opacity: 0.5 }} />
          <div style={{ fontWeight: 600 }}>No Pan Data Available</div>
          <div style={{ fontSize: 13 }}>
            {isSupervisor
              ? 'Ask your Manager to assign location plots to you in Pan Assignments.'
              : 'Click + Add New Area above to create an area, plots, and interactive Patthy & Theppam grids.'}
          </div>
        </div>
      ) : (
        visiblePlots.map((plot) => {
          const allPans = plotPansMap[plot.PlotId] || [];
          const patthyPans = allPans.filter((p) => p.PanCategory === 'PATTHY');
          const theppamPans = allPans.filter((p) => p.PanCategory === 'THEPPAM');

          return (
            <div key={plot.PlotId} className="card" style={{ padding: 18 }}>
              <div className="flex-gap" style={{ justifyContent: 'space-between', marginBottom: 14, borderBottom: '1px solid #e2e8f0', paddingBottom: 10 }}>
                <div>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#0d9488', textTransform: 'uppercase' }}>{plot.LocationCode}</span>
                  <h3 style={{ margin: '2px 0 0', fontSize: 17, fontWeight: 700 }}>
                    <Layers size={16} style={{ display: 'inline', marginRight: 6 }} />
                    {plot.PlotName}
                  </h3>
                </div>
                <div className="flex-gap">
                  <span style={{ fontSize: 12, background: '#fef3c7', color: '#92400e', padding: '4px 10px', borderRadius: 8, fontWeight: 600 }}>
                    Patthy: {patthyPans.length}
                  </span>
                  <span style={{ fontSize: 12, background: '#ccfbf1', color: '#115e59', padding: '4px 10px', borderRadius: 8, fontWeight: 600 }}>
                    Theppam: {theppamPans.length}
                  </span>
                  {isManager && (
                    <>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setActiveAreaForSetup(plot.LocationCode)}>
                        <Plus size={13} /> Add More Plots
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(plot)}>
                        <Trash2 size={13} /> Delete
                      </button>
                    </>
                  )}
                </div>
              </div>

              {patthyPans.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#b45309', marginBottom: 8 }}>
                    PATTHY GRID ({patthyPans.length}) — Click any tile to {isSupervisor ? 'enter readings & photos' : isManager ? 'set target / view records' : 'view all records'}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: 10 }}>
                    {patthyPans.map((pan, i) => renderTile(pan, i, true))}
                  </div>
                </div>
              )}

              {theppamPans.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#0f766e', marginBottom: 8 }}>
                    THEPPAM GRID ({theppamPans.length}) — Click any tile to {isSupervisor ? 'enter readings & photos' : isManager ? 'set target / view records' : 'view all records'}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: 10 }}>
                    {theppamPans.map((pan, i) => renderTile(pan, i, false))}
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}

      {/* Popup Modal on Tile Click (All Roles) */}
      <Modal
        isOpen={Boolean(selectedPan)}
        onClose={() => { if (!saving) setSelectedPan(null); }}
        title={`${selectedPan?.PanName || ''} (${selectedPan?.PanNumber || ''})`}
      >
        <div className="space-y-4">
          {/* Manager Target Summary */}
          <div style={{ padding: 12, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 13 }}>
            <strong>Manager Target:</strong>{' '}
            Width: <strong>{selectedPan?.PanWidthM ?? '—'} m</strong> · Height: <strong>{selectedPan?.PanHeightM ?? '—'} m</strong> ·
            Vertical Lines: <strong>{selectedPan?.VerticalLines ?? '—'}</strong> · Horizontal Lines: <strong>{selectedPan?.HorizontalLines ?? '—'}</strong>
          </div>

          {/* Manager Form */}
          {isManager && (
            <form onSubmit={handleSaveDimensions} style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>Manager — Set Width, Height &amp; Line Counts</div>
              <div className="form-grid mb-3">
                <div className="form-group">
                  <label className="form-label"><Ruler size={12} style={{ display: 'inline' }} /> Width (m) *</label>
                  <input type="number" step="0.01" min="0.1" required className="form-control" value={dimForm.panWidthM} onChange={(e) => setDimForm({ ...dimForm, panWidthM: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label"><Ruler size={12} style={{ display: 'inline' }} /> Height (m) *</label>
                  <input type="number" step="0.01" min="0.1" required className="form-control" value={dimForm.panHeightM} onChange={(e) => setDimForm({ ...dimForm, panHeightM: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Vertical Line Count</label>
                  <input type="number" min="0" className="form-control" value={dimForm.verticalLines} onChange={(e) => setDimForm({ ...dimForm, verticalLines: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Horizontal Line Count</label>
                  <input type="number" min="0" className="form-control" value={dimForm.horizontalLines} onChange={(e) => setDimForm({ ...dimForm, horizontalLines: e.target.value })} />
                </div>
              </div>
              <div className="flex-gap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={dimForm.applyToPlot} onChange={(e) => setDimForm({ ...dimForm, applyToPlot: e.target.checked })} />
                  Apply to all {selectedPan?.PanCategory} in this Plot
                </label>
                <button type="submit" className="btn btn-teal btn-sm" disabled={saving}>{saving ? 'Saving...' : 'Save Target'}</button>
              </div>
            </form>
          )}

          {/* Supervisor Entry Form */}
          {isSupervisor && (
            <form onSubmit={handleSaveSupervisorEntry} style={{ padding: 12, border: '1px solid #0d9488', borderRadius: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10, color: '#0f766e' }}>Supervisor — Enter Daily Pan Readings &amp; Photo Evidence</div>
              <div className="form-grid mb-3">
                <div className="form-group">
                  <label className="form-label">Entry Date *</label>
                  <input type="date" required className="form-control" value={supForm.entryDate} onChange={(e) => setSupForm({ ...supForm, entryDate: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Salt Production (MT)</label>
                  <input type="number" step="0.01" min="0" className="form-control" value={supForm.harvestedSaltMT} onChange={(e) => setSupForm({ ...supForm, harvestedSaltMT: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Width (m) *</label>
                  <input type="number" step="0.01" min="0.1" required className="form-control" value={supForm.panWidthM} onChange={(e) => setSupForm({ ...supForm, panWidthM: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Height (m) *</label>
                  <input type="number" step="0.01" min="0.1" required className="form-control" value={supForm.panHeightM} onChange={(e) => setSupForm({ ...supForm, panHeightM: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Vertical Lines</label>
                  <input type="number" min="0" className="form-control" value={supForm.completedVerticalLines} onChange={(e) => setSupForm({ ...supForm, completedVerticalLines: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Horizontal Lines</label>
                  <input type="number" min="0" className="form-control" value={supForm.completedHorizontalLines} onChange={(e) => setSupForm({ ...supForm, completedHorizontalLines: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Brine Density (°Bé) *</label>
                  <input type="number" step="0.1" required className="form-control" value={supForm.currentDegree} onChange={(e) => setSupForm({ ...supForm, currentDegree: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Density Photo Evidence *</label>
                  <input type="file" accept="image/*" required={!supForm.densityPhotoUrl} className="form-control" onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'densityPhotoUrl')} />
                  {supForm.densityPhotoUrl && <span style={{ fontSize: 11, color: '#059669' }}>Uploaded</span>}
                </div>
                <div className="form-group">
                  <label className="form-label">Temperature (°C) *</label>
                  <input type="number" step="0.1" required className="form-control" value={supForm.temperatureC} onChange={(e) => setSupForm({ ...supForm, temperatureC: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Temperature Photo Evidence *</label>
                  <input type="file" accept="image/*" required={!supForm.temperaturePhotoUrl} className="form-control" onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'temperaturePhotoUrl')} />
                  {supForm.temperaturePhotoUrl && <span style={{ fontSize: 11, color: '#059669' }}>Uploaded</span>}
                </div>
                <div className="form-group full">
                  <label className="form-label">Remarks</label>
                  <input className="form-control" value={supForm.remarks} onChange={(e) => setSupForm({ ...supForm, remarks: e.target.value })} />
                </div>
              </div>
              <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Submitting...' : 'Submit & Validate Entry'}</button>
              </div>
            </form>
          )}

          {/* All Data Records & Photo Evidence (Visible to All Roles) */}
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>All Recorded Entries &amp; Photo Evidence</div>
            {recordsLoading ? (
              <div className="text-muted" style={{ fontSize: 12 }}>Loading records...</div>
            ) : panRecords.length === 0 ? (
              <div className="text-muted" style={{ fontSize: 12 }}>No supervisor entries recorded for this pan yet.</div>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
                <table className="erp-table" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>W × H</th>
                      <th>V / H Lines</th>
                      <th>Salt (MT)</th>
                      <th>Density &amp; Photo</th>
                      <th>Temp &amp; Photo</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {panRecords.map((rec) => {
                      const recAlert = rec.ValidationStatus && !['NORMAL', 'WITHIN RANGE', 'APPROVED'].includes(rec.ValidationStatus);
                      return (
                        <tr key={rec.PanEntryId} style={{ background: recAlert ? '#fef2f2' : '#ecfdf5' }}>
                          <td>{String(rec.EntryDate).slice(0, 10)}</td>
                          <td>{rec.PanWidthM ?? '-'} × {rec.PanHeightM ?? '-'}</td>
                          <td>{rec.CompletedVerticalLines ?? '-'} / {rec.CompletedHorizontalLines ?? '-'}</td>
                          <td>{rec.HarvestedSaltMT ?? '-'}</td>
                          <td>
                            {rec.CurrentDegree ?? '-'}°Bé{' '}
                            {rec.DensityPhotoUrl && <a href={rec.DensityPhotoUrl} target="_blank" rel="noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>[Photo]</a>}
                          </td>
                          <td>
                            {rec.TemperatureC ?? '-'}°C{' '}
                            {rec.TemperaturePhotoUrl && <a href={rec.TemperaturePhotoUrl} target="_blank" rel="noreferrer" style={{ color: '#2563eb', textDecoration: 'underline' }}>[Photo]</a>}
                          </td>
                          <td>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: 999,
                                fontSize: 11,
                                fontWeight: 700,
                                background: recAlert ? '#dc2626' : '#059669',
                                color: '#ffffff',
                              }}
                            >
                              {recAlert ? `NOT ACHIEVED (${rec.ValidationStatus})` : `ACHIEVED (${rec.ValidationStatus})`}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => { if (!saving) setDeleteTarget(null); }}
        onConfirm={handleDeletePlot}
        title="Delete Plot & Grid?"
        message={`Remove ${deleteTarget?.LocationCode} — ${deleteTarget?.PlotName} and its Patthy/Theppam grid?`}
        confirmLabel="Delete"
        confirmVariant="btn-danger"
        loading={saving}
      />
    </div>
  );
}
