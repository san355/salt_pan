import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, ArrowLeftRight, CheckCircle2, Layers, Plus,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import Modal from './Modal';
import DataTable from './DataTable';
import StatusBadge from './StatusBadge';
import { formatDate, formatDateTime, formatNumber } from '../utils/formatters';
import { usePanLabels } from '../utils/panLabels';

function extractPanSeq(pan) {
  const name = String(pan?.PanName || pan?.PanNumber || '');
  const m = name.match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : Number(pan?.SaltpanId || 0);
}

function sortAscending(list) {
  return [...list].sort((a, b) => extractPanSeq(a) - extractPanSeq(b) || a.SaltpanId - b.SaltpanId);
}

const AREAS_CACHE_KEY = 'sbm_areas_plots_v1';

function readAreasCache() {
  try {
    const raw = sessionStorage.getItem(AREAS_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function PipeInspectionCard({ rows = [], title = 'Monthly Pipe Details (AI Dirt Detection)', showPanColumn = true }) {
  const uploadedRows = rows.filter((p) => Boolean(p?.PhotoUrl && String(p.PhotoUrl).trim()));
  if (uploadedRows.length === 0) return null;
  const dirtyCount = uploadedRows.filter((p) => p.AiStatus === 'DIRTY').length;

  const cols = [
    { key: 'InspectionDate', label: 'Date', render: (r) => formatDate(r.InspectionDate) },
    ...(showPanColumn
      ? [{
          key: 'PanNumber',
          label: 'Plot / Pan',
          render: (r) => `${r.PlotName ? `${r.PlotName} • ` : ''}${r.PanNumber}${r.PanCategory ? ` (${r.PanCategory === 'THEPPAM' ? 'Theppam' : 'Patthy'})` : ''}`,
        }]
      : []),
    {
      key: 'PhotoUrl',
      label: 'Pipe Photo',
      render: (r) => (
        <a href={r.PhotoUrl} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <img src={r.PhotoUrl} alt="Pipe" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} />
          <span>View</span>
        </a>
      ),
    },
    {
      key: 'AiStatus',
      label: 'AI Detection',
      render: (r) => (
        <span className={`status-badge ${r.AiStatus === 'DIRTY' ? 'badge-danger' : 'badge-success'}`}>
          {r.AiStatus} ({r.DirtPercentage}%)
        </span>
      ),
    },
    { key: 'DetectedDetails', label: 'AI Findings' },
    { key: 'ActionRecommendation', label: 'Action Required' },
    { key: 'UploadedByName', label: 'Supervisor', render: (r) => r.UploadedByName || '-' },
  ];

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title">{title}</span>
        <span style={{ fontSize: 12, color: dirtyCount > 0 ? '#b91c1c' : 'var(--color-text-muted)', fontWeight: dirtyCount > 0 ? 700 : 400 }}>
          {dirtyCount > 0 ? `${dirtyCount} dirty pipe(s) requiring cleaning` : `${uploadedRows.length} clean pipe photo(s)`}
        </span>
      </div>
      <div className="dash-table-scroll">
        <DataTable keyField="InspectionId" rows={uploadedRows} columns={cols} />
      </div>
    </div>
  );
}

const DashboardAreaPlotSection = forwardRef(function DashboardAreaPlotSection(
  { startDate = null, endDate = null, onAddArea = null },
  ref
) {
  const { toast } = useToast();
  const { patthyLabel, theppamLabel } = usePanLabels();

  const [plots, setPlots] = useState(() => readAreasCache());
  const [loading, setLoading] = useState(() => readAreasCache().length === 0);
  const [error, setError] = useState('');

  // Selected Area for Plots popup modal
  const [focusedAreaCode, setFocusedAreaCode] = useState(null);
  const [areaModalOpen, setAreaModalOpen] = useState(false);

  // Selected Plot for Production Details + Virtual Grid popup modal
  const [selectedPlot, setSelectedPlot] = useState(null);
  const [plotPans, setPlotPans] = useState([]);
  const [pansLoading, setPansLoading] = useState(false);

  // Selected Pan inside Virtual Grid for popup message + detailed report
  const [inspectedPan, setInspectedPan] = useState(null);
  const [panDetailLoading, setPanDetailLoading] = useState(false);
  const [panDetailData, setPanDetailData] = useState(null);
  const [editingPlotId, setEditingPlotId] = useState(null);
  const isEditingSelectedPlot = Boolean(selectedPlot && editingPlotId === selectedPlot.PlotId);
  const [updatingPanId, setUpdatingPanId] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    const qs = params.toString() ? `?${params.toString()}` : '';

    axiosClient
      .get(`/location-plots/pan-data${qs}`)
      .then((res) => {
        if (!active) return;
        const rows = res.data?.data || [];
        setPlots(rows);
        setError('');
        try {
          sessionStorage.setItem(AREAS_CACHE_KEY, JSON.stringify(rows));
        } catch { /* ignore storage quota errors */ }
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [startDate, endDate, refreshTick]);

  // Aggregate Areas from SQL plots
  const areas = useMemo(() => {
    const map = {};
    for (const pl of plots) {
      const code = pl.LocationCode || 'General';
      if (!map[code]) {
        map[code] = {
          areaCode: code,
          areaName: pl.LocationName || code,
          plotCount: 0,
          patthyCount: 0,
          theppamCount: 0,
          areaAcres: 0,
          saltMT: 0,
          harvestedMT: 0,
          gypsumMT: 0,
          plots: [],
        };
      }
      const grp = map[code];
      grp.plotCount += 1;
      grp.patthyCount += Number(pl.PatthyCount || 0);
      grp.theppamCount += Number(pl.TheppamCount || 0);
      grp.areaAcres += Number(pl.AreaAcres || 0);
      grp.saltMT += Number(pl.SaltMT || 0);
      grp.harvestedMT += Number(pl.HarvestedMT || 0);
      grp.gypsumMT += Number(pl.GypsumMT || 0);
      grp.invalidCount = (grp.invalidCount || 0) + Number(pl.InvalidCount || 0);
      grp.unapprovedCount = (grp.unapprovedCount || 0) + Number(pl.UnapprovedCount || 0);
      grp.maintCount = (grp.maintCount || 0) + Number(pl.MaintenanceIssueCount || 0);
      grp.warningAlertCount = (grp.warningAlertCount || 0) + Number(pl.WarningAlertCount || 0);
      if (pl.PlotHealthStatus === 'RED') grp.hasRedPlot = true;
      if (pl.PlotHealthStatus === 'YELLOW') grp.hasYellowPlot = true;
      grp.plots.push(pl);
    }
    return Object.values(map).map((a) => {
      const areaHealthStatus = a.hasRedPlot || a.invalidCount > 0
        ? 'RED'
        : (a.hasYellowPlot || a.unapprovedCount > 0 || a.maintCount > 0 || a.warningAlertCount > 0)
          ? 'YELLOW'
          : 'GREEN';
      const reasons = [];
      if (a.invalidCount > 0 || a.hasRedPlot) reasons.push(`Invalidation (${a.invalidCount || 1})`);
      else if (areaHealthStatus === 'YELLOW') {
        if (a.unapprovedCount > 0) reasons.push(`Unapproved (${a.unapprovedCount})`);
        if (a.maintCount > 0) reasons.push(`Maint. (${a.maintCount})`);
        if (a.warningAlertCount > 0) reasons.push(`Warnings (${a.warningAlertCount})`);
      } else {
        reasons.push('All OK');
      }
      return {
        ...a,
        areaHealthStatus,
        areaStatusReason: reasons.join(' · '),
      };
    });
  }, [plots]);

  const areaShareData = useMemo(() => {
    const totalSaltMT = areas.reduce((s, a) => s + Number(a.saltMT || 0), 0);
    const rows = areas.map((a) => ({
      ...a,
      name: a.areaCode,
      pct: totalSaltMT > 0 ? Number(((Number(a.saltMT || 0) / totalSaltMT) * 100).toFixed(0)) : 0,
    }));
    const topArea = rows.reduce((best, cur) => (cur.saltMT > (best?.saltMT ?? -1) ? cur : best), rows[0] || null);
    return { totalSaltMT, rows, topArea };
  }, [areas]);

  const activeArea = useMemo(() => {
    if (!focusedAreaCode) return null;
    return (
      areaShareData.rows.find((a) => a.areaCode === focusedAreaCode) || {
        areaCode: focusedAreaCode,
        areaName: focusedAreaCode,
        plotCount: 0,
        patthyCount: 0,
        theppamCount: 0,
        areaAcres: 0,
        saltMT: 0,
        harvestedMT: 0,
        gypsumMT: 0,
        pct: 0,
        plots: [],
      }
    );
  }, [focusedAreaCode, areaShareData.rows]);

  const plotShareData = useMemo(() => {
    const areaPlots = activeArea?.plots || [];
    const totalAreaSaltMT = areaPlots.reduce((s, p) => s + Number(p.SaltMT || 0), 0);
    const rows = areaPlots.map((p) => {
      const saltMT = Number(p.SaltMT || 0);
      return {
        ...p,
        name: p.PlotName,
        saltMT,
        pct: totalAreaSaltMT > 0 ? Number(((saltMT / totalAreaSaltMT) * 100).toFixed(0)) : 0,
      };
    });
    const topPlot = rows.reduce((best, cur) => (cur.saltMT > (best?.saltMT ?? -1) ? cur : best), rows[0] || null);
    return { totalAreaSaltMT, rows, topPlot };
  }, [activeArea]);

  const handleOpenArea = (areaCode) => {
    if (!areaCode) return;
    setFocusedAreaCode(areaCode);
    setSelectedPlot(null);
    setPlotPans([]);
    setAreaModalOpen(true);
  };

  const openPlotDetailsModal = async (plot) => {
    if (!plot) return;
    setFocusedAreaCode(plot.LocationCode || focusedAreaCode);
    setSelectedPlot(plot);
    setPansLoading(true);
    setPlotPans([]);
    try {
      const p = new URLSearchParams({ sectionId: String(plot.PlotId), limit: '500' });
      if (startDate) p.set('startDate', startDate);
      if (endDate) p.set('endDate', endDate);
      const res = await axiosClient.get(`/location-plots/grid?${p.toString()}`);
      setPlotPans(res.data?.data?.rows || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setPansLoading(false);
    }
  };

  const handleOpenPlot = (areaCode, plotName, plotId = null) => {
    let target = null;
    if (plotId) {
      target = plots.find((pl) => Number(pl.PlotId) === Number(plotId));
    }
    if (!target && plotName) {
      target = plots.find(
        (pl) =>
          (!areaCode || String(pl.LocationCode).toLowerCase() === String(areaCode).toLowerCase()) &&
          String(pl.PlotName).toLowerCase() === String(plotName).toLowerCase()
      );
    }
    if (target) {
      openPlotDetailsModal(target);
    } else if (areaCode) {
      handleOpenArea(areaCode);
    }
  };

  useImperativeHandle(ref, () => ({
    openArea: handleOpenArea,
    openPlot: handleOpenPlot,
    refresh: () => setRefreshTick((t) => t + 1),
  }));

  const theppamList = useMemo(
    () => sortAscending(plotPans.filter((p) => p.PanCategory === 'THEPPAM')),
    [plotPans]
  );
  const patthyList = useMemo(
    () => sortAscending(plotPans.filter((p) => p.PanCategory !== 'THEPPAM')),
    [plotPans]
  );

  const openPanDetailsPopup = async (pan, shortCode) => {
    setInspectedPan({ ...pan, shortCode });
    setPanDetailLoading(true);
    setPanDetailData(null);
    try {
      const res = await axiosClient.get(`/location-plots/grid/${pan.SaltpanId}/details`);
      setPanDetailData(res.data?.data || null);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setPanDetailLoading(false);
    }
  };

  const handleTogglePanCategory = async (pan) => {
    if (!pan || updatingPanId) return;
    const nextCategory = pan.PanCategory === 'THEPPAM' ? 'PATTHY' : 'THEPPAM';
    const nextLabel = nextCategory === 'THEPPAM' ? theppamLabel : patthyLabel;
    setUpdatingPanId(pan.SaltpanId);
    try {
      const res = await axiosClient.put(`/location-plots/pan-category/${pan.SaltpanId}`, {
        panCategory: nextCategory,
      });
      const updated = res.data?.data;
      const counts = res.data?.counts;
      setPlotPans((prev) =>
        prev.map((p) =>
          p.SaltpanId === pan.SaltpanId
            ? {
                ...p,
                PanCategory: updated?.PanCategory || nextCategory,
                PanType: updated?.PanType || p.PanType,
                PanName: updated?.PanName || p.PanName,
              }
            : p
        )
      );
      if (counts && selectedPlot) {
        setSelectedPlot((prev) =>
          prev
            ? {
                ...prev,
                PatthyCount: counts.PatthyCount,
                TheppamCount: counts.TheppamCount,
              }
            : prev
        );
      }
      if (inspectedPan?.SaltpanId === pan.SaltpanId) {
        setInspectedPan((prev) =>
          prev
            ? {
                ...prev,
                PanCategory: updated?.PanCategory || nextCategory,
                PanType: updated?.PanType || prev.PanType,
                PanName: updated?.PanName || prev.PanName,
              }
            : prev
        );
      }
      setRefreshTick((t) => t + 1);
      toast.success(`${pan.PanName || pan.PanNumber} converted to ${nextLabel}`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setUpdatingPanId(null);
    }
  };

  const renderShortCodeCell = (pan, shortCode, isTheppam) => {
    const fullName = pan.PanName || pan.PanNumber;
    const isDirtyPipe = Boolean(pan.LatestPipePhotoUrl && pan.LatestPipeAiStatus === 'DIRTY');
    const health = isDirtyPipe
      ? 'RED'
      : (pan.PanHealthStatus || (
          pan.GridStatus === 'ALERT' ? 'RED' : pan.GridStatus === 'PENDING' ? 'YELLOW' : 'GREEN'
        ));
    const healthClass =
      health === 'RED'
        ? 'vp-cell-invalid'
        : health === 'YELLOW'
          ? 'vp-cell-warning'
          : (isTheppam ? 'vp-cell-theppam' : 'vp-cell-patthy');
    const healthLabel =
      isDirtyPipe ? 'Invalid (Dirty Pipe)' : health === 'RED' ? 'Notice' : health === 'YELLOW' ? 'Warning / Unapproved' : 'All OK';
    const targetLabel = isTheppam ? patthyLabel : theppamLabel;
    const isUpdating = updatingPanId === pan.SaltpanId;
    return (
      <button
        key={pan.SaltpanId}
        type="button"
        disabled={isUpdating}
        onClick={() => (isEditingSelectedPlot ? handleTogglePanCategory(pan) : openPanDetailsPopup(pan, shortCode))}
        className={`vp-cell ${isTheppam ? 'is-theppam ' : 'is-patthy '}${healthClass}`}
        style={isEditingSelectedPlot ? { outline: '1.5px dashed #1d4ed8', outlineOffset: '-2px', opacity: isUpdating ? 0.6 : 1 } : undefined}
        title={
          isEditingSelectedPlot
            ? `${fullName} — Click to convert to ${targetLabel}`
            : `${fullName} (${healthLabel}) — Click for details${Number(pan.TotalSaltMT || 0) > 0 ? ` | Salt: ${formatNumber(pan.TotalSaltMT, 0)} MT` : ''}`
        }
      >
        <span className="vp-cell-code">
          {shortCode}
          {isEditingSelectedPlot && <span style={{ marginLeft: 4, fontSize: 10, color: '#1d4ed8' }}>⇄</span>}
        </span>
      </button>
    );
  };

  return (
    <div className="mb-3">
      {/* All Area List Card (One Single Horizontal Line, Validation Colored) */}
      <div className="card">
        <div className="card-header" style={{ padding: '8px 12px', flexWrap: 'wrap', gap: 8 }}>
          <span className="card-title"><Layers size={15} /> All Areas</span>
          <div className="area-legend-inline" style={{ flexWrap: 'wrap', gap: 10 }}>
            {onAddArea && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onAddArea}>
                <Plus size={13} /> Add Area
              </button>
            )}
            <span className="plot-legend-item is-green"><i /> OK</span>
            <span className="plot-legend-item is-yellow"><i /> Warning</span>
            <span className="plot-legend-item is-red"><i /> Notice</span>
          </div>
        </div>
        <div className="card-body" style={{ padding: '8px 10px' }}>
          {loading && areas.length === 0 ? (
            <div className="state-box-sm">Loading areas...</div>
          ) : error ? (
            <div className="alert-banner danger">{error}</div>
          ) : areas.length === 0 ? (
            <div className="state-box-sm">No areas configured yet.</div>
          ) : (
            <div className="dash-area-grid">
              {areaShareData.rows.map((a) => {
                const areaDisplayName = a.areaName && a.areaName !== a.areaCode
                  ? `${a.areaCode} — ${a.areaName}`
                  : a.areaCode;
                const areaHealthClass =
                  a.areaHealthStatus === 'RED'
                    ? 'area-red'
                    : a.areaHealthStatus === 'YELLOW'
                      ? 'area-yellow'
                      : 'area-green';
                return (
                  <button
                    key={a.areaCode}
                    type="button"
                    className={`dash-area-tile dash-area-name-tile ${areaHealthClass} ${focusedAreaCode === a.areaCode ? 'is-active' : ''}`}
                    onClick={() => handleOpenArea(a.areaCode)}
                    title={`${areaDisplayName}: ${a.areaStatusReason || 'All OK'}`}
                  >
                    <span className="dash-area-code">{areaDisplayName}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Modal 1: Only Plots inside Selected Area with Red/Yellow/Green Status */}
      <Modal
        isOpen={areaModalOpen && Boolean(activeArea) && !selectedPlot}
        onClose={() => setAreaModalOpen(false)}
        title={activeArea ? `${activeArea.areaCode} — Plots` : 'Area Plots'}
        wide
      >
        {activeArea && (
          <div className="space-y-3">
            <div className="plot-legend-strip" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                <span className="plot-legend-item is-green"><i /> All OK</span>
                <span className="plot-legend-item is-yellow"><i /> Warning (Manager Unapproved / Machinery Maint.)</span>
                <span className="plot-legend-item is-red"><i /> Supervisor Notice</span>
              </div>
              {onAddArea && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setAreaModalOpen(false);
                    onAddArea();
                  }}
                >
                  <Plus size={13} /> Add Area
                </button>
              )}
            </div>

            {plotShareData.rows.length === 0 ? (
              <div className="state-box-sm">No plots found for this area.</div>
            ) : (
              <div className="dash-plot-grid">
                {plotShareData.rows.map((pl) => {
                  const statusClass =
                    pl.PlotHealthStatus === 'RED'
                      ? 'plot-red'
                      : pl.PlotHealthStatus === 'YELLOW'
                        ? 'plot-yellow'
                        : 'plot-green';
                  return (
                    <button
                      key={pl.PlotId}
                      type="button"
                      className={`dash-plot-tile ${statusClass}`}
                      onClick={() => openPlotDetailsModal(pl)}
                      title={pl.StatusReason || 'All OK'}
                    >
                      <div className="dash-area-tile-top">
                        <span className="dash-plot-name">{pl.PlotName}</span>
                        <span className={`plot-status-pill ${statusClass}`}>
                          {pl.PlotHealthStatus === 'RED'
                            ? 'Notice'
                            : pl.PlotHealthStatus === 'YELLOW'
                              ? 'Warning'
                              : 'OK'}
                        </span>
                      </div>
                      <div className="plot-status-reason">{pl.StatusReason || 'All OK'}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Modal 2: Selected Plot -> Production Details + Virtual Grid (Names Only) */}
      <Modal
        isOpen={Boolean(selectedPlot)}
        onClose={() => { setSelectedPlot(null); setPlotPans([]); setEditingPlotId(null); }}
        title={
          selectedPlot
            ? `${selectedPlot.LocationCode} — ${selectedPlot.PlotName} (Virtual Grid)`
            : 'Plot Details'
        }
        wide
      >
        {selectedPlot && (
          <div className="space-y-3">
            {activeArea && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => { setSelectedPlot(null); setPlotPans([]); setEditingPlotId(null); setAreaModalOpen(true); }}
              >
                <ArrowLeft size={14} /> Back to {activeArea.areaCode} Plots
              </button>
            )}

            {/* Realistic Merged Virtual Saltpan Grid: Theppam (T1..TN) directly merged with Patthy (P1..PM) */}
            <div>
              {pansLoading ? (
                <div className="state-box-sm">Loading virtual saltpan layout...</div>
              ) : plotPans.length === 0 ? (
                <div className="state-box-sm">No Theppam or Patthy pans found for this plot.</div>
              ) : (
                <div>
                  <div className="vp-top-meta">
                    <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                      {theppamList.length > 0 && (
                        <span className="vp-meta-tag is-theppam">{theppamLabel.toUpperCase()}: T1–T{theppamList.length}</span>
                      )}
                      {patthyList.length > 0 && (
                        <span className="vp-meta-tag is-patthy">{patthyLabel.toUpperCase()}: P1–P{patthyList.length}</span>
                      )}
                    </div>
                    <div className="area-legend-inline" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${isEditingSelectedPlot ? 'btn-primary' : 'btn-outline'}`}
                        onClick={() => setEditingPlotId((prev) => (prev === selectedPlot.PlotId ? null : selectedPlot.PlotId))}
                        title={`Switch pans between ${theppamLabel} and ${patthyLabel}`}
                      >
                        <ArrowLeftRight size={13} /> {isEditingSelectedPlot ? 'Done Editing' : `Edit ${theppamLabel} / ${patthyLabel}`}
                      </button>
                      <span className="plot-legend-item is-green"><i /> OK</span>
                      <span className="plot-legend-item is-yellow"><i /> Warning</span>
                      <span className="plot-legend-item is-red"><i /> Notice</span>
                    </div>
                  </div>
                  {isEditingSelectedPlot && (
                    <div
                      style={{
                        marginBottom: 8,
                        padding: '7px 12px',
                        borderRadius: 8,
                        background: '#eff6ff',
                        border: '1px solid #93c5fd',
                        color: '#1e40af',
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      Edit Mode Active: Click any pan cell below to convert {theppamLabel} ↔ {patthyLabel}. Changes sync to Daily Pan Reports, Supervisor Entry &amp; all Dashboards.
                    </div>
                  )}
                  <div
                    className="vp-basin"
                    style={(() => {
                      const tRows = Math.ceil(theppamList.length / 4);
                      const pRows = Math.ceil(patthyList.length / 4);
                      const totalRows = Math.max(1, tRows * 2 + pRows);
                      const targetPx = Math.max(30, Math.min(40, Math.floor(420 / totalRows)));
                      const fontPx = 11.5;
                      return {
                        '--vp-cell-h': `${targetPx}px`,
                        '--vp-cell-font': `${fontPx}px`,
                      };
                    })()}
                  >
                    {theppamList.length > 0 && (
                      <div className="vp-zone vp-zone-theppam">
                        <div className="vp-grid-4">
                          {theppamList.map((pan, idx) => renderShortCodeCell(pan, `T${idx + 1}`, true))}
                          {Array.from({ length: (4 - (theppamList.length % 4)) % 4 }).map((_, idx) => (
                            <div key={`t-pad-${idx}`} className="vp-cell vp-cell-empty is-theppam">✕</div>
                          ))}
                        </div>
                      </div>
                    )}

                    {patthyList.length > 0 && (
                      <div className={`vp-zone vp-zone-patthy ${theppamList.length > 0 ? 'has-merged-seam' : ''}`}>
                        <div className="vp-grid-4">
                          {patthyList.map((pan, idx) => renderShortCodeCell(pan, `P${idx + 1}`, false))}
                          {Array.from({ length: (4 - (patthyList.length % 4)) % 4 }).map((_, idx) => (
                            <div key={`p-pad-${idx}`} className="vp-cell vp-cell-empty is-patthy">✕</div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal 3: Clicked Pan Popup Showing ONLY Invalid or Warning Details */}
      <Modal
        isOpen={Boolean(inspectedPan)}
        onClose={() => { setInspectedPan(null); setPanDetailData(null); }}
        title={
          inspectedPan
            ? `${inspectedPan.shortCode} — ${inspectedPan.PanName || inspectedPan.PanNumber}`
            : 'Pan Status'
        }
        wide
      >
        {inspectedPan && (() => {
          const invalidRows = (panDetailData?.validationResults || []).filter(
            (v) => v.Severity !== 'NORMAL' && v.Status !== 'NORMAL'
          );
          const alerts = (panDetailData?.alerts || []).filter((a) => !a.IsAcknowledged);
          const unapprovedEntries = (panDetailData?.dailyEntries || []).filter(
            (e) => ['SUBMITTED', 'PENDING', 'PENDING MANAGER REVIEW', 'UNDER_REVIEW', 'CORRECTION_REQUESTED'].includes(e.ApprovalStatus || 'SUBMITTED')
          );
          const pendingApprovals = panDetailData?.pendingApprovals || [];
          const maintIssues = panDetailData?.machineryIssues || [];
          const panPipes = (panDetailData?.pipeInspections || []).filter((p) => Boolean(p?.PhotoUrl && String(p.PhotoUrl).trim()));
          const latestDirtyPipe = panPipes[0]?.AiStatus === 'DIRTY'
            ? panPipes[0]
            : (inspectedPan.LatestPipePhotoUrl && inspectedPan.LatestPipeAiStatus === 'DIRTY'
                ? { DirtPercentage: inspectedPan.LatestPipeDirtPct }
                : null);
          const health = latestDirtyPipe
            ? 'RED'
            : (inspectedPan.PanHealthStatus || (
                inspectedPan.GridStatus === 'ALERT' ? 'RED' : inspectedPan.GridStatus === 'PENDING' ? 'YELLOW' : 'GREEN'
              ));

          return (
            <div className="space-y-3">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, color: '#334155' }}>
                  Current Pan Type:{' '}
                  <span style={{ color: inspectedPan.PanCategory === 'THEPPAM' ? '#0369a1' : '#334155', fontWeight: 800 }}>
                    {inspectedPan.PanCategory === 'THEPPAM' ? theppamLabel : patthyLabel}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={updatingPanId === inspectedPan.SaltpanId}
                  onClick={() => handleTogglePanCategory(inspectedPan)}
                >
                  <ArrowLeftRight size={13} />{' '}
                  {updatingPanId === inspectedPan.SaltpanId
                    ? 'Updating...'
                    : `Switch to ${inspectedPan.PanCategory === 'THEPPAM' ? patthyLabel : theppamLabel}`}
                </button>
              </div>
              {health === 'RED' ? (
                <div className="alert-banner danger" style={{ marginBottom: 0 }}>
                  <AlertTriangle size={18} style={{ flexShrink: 0 }} />
                  <div>
                    <div style={{ fontWeight: 800 }}>
                      INVALID: {inspectedPan.PanName || inspectedPan.PanNumber}
                    </div>
                    <div style={{ fontSize: 12.5, marginTop: 2 }}>
                      {latestDirtyPipe
                        ? `Pipe is DIRTY (${latestDirtyPipe.DirtPercentage ?? 0}% dirt detected by AI) — pipe cleaning and clean photo upload required.`
                        : invalidRows.length > 0
                          ? `${invalidRows.length} invalid rule(s): ${invalidRows.slice(0, 3).map((r) => `${r.RuleName} (${r.ActualValue} vs ${r.ExpectedValue || '-'})`).join('; ')}`
                          : (alerts[0]?.Message || 'Out-of-range or critical invalid supervisor submission detected.')}
                    </div>
                  </div>
                </div>
              ) : health === 'YELLOW' ? (
                <div className="alert-banner warning" style={{ marginBottom: 0 }}>
                  <AlertTriangle size={18} style={{ flexShrink: 0 }} />
                  <div>
                    <div style={{ fontWeight: 800 }}>
                      WARNING: {inspectedPan.PanName || inspectedPan.PanNumber}
                    </div>
                    <div style={{ fontSize: 12.5, marginTop: 2 }}>
                      {unapprovedEntries.length + pendingApprovals.length > 0 &&
                        `Pending Manager Approval: ${unapprovedEntries.length + pendingApprovals.length} record(s). `}
                      {maintIssues.length > 0 &&
                        `Machinery Maintenance / Breakdown: ${maintIssues.length} open item(s). `}
                      {alerts[0]?.Message || ''}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="alert-banner success" style={{ marginBottom: 0 }}>
                  <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
                  <div>
                    <strong>All OK:</strong> No notice or warning items on this pan.
                  </div>
                </div>
              )}

              {panDetailLoading ? (
                <div className="state-box-sm">Loading invalid / warning details...</div>
              ) : (
                <div className="space-y-3">
                  {invalidRows.length > 0 && (
                    <div className="card">
                      <div className="card-header"><span className="card-title">Notice Validation Details</span></div>
                      <div className="dash-table-scroll">
                        <DataTable
                          keyField="ValidationId"
                          rows={invalidRows}
                          columns={[
                            { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
                            { key: 'SupervisorName', label: 'Supervisor' },
                            { key: 'RuleName', label: 'Notice Field / Rule' },
                            { key: 'ActualValue', label: 'Actual', render: (r) => <strong>{r.ActualValue ?? '-'}</strong> },
                            { key: 'ExpectedValue', label: 'Expected', render: (r) => r.ExpectedValue ?? '-' },
                            { key: 'Severity', label: 'Severity', render: (r) => <StatusBadge status={r.Severity} /> },
                          ]}
                        />
                      </div>
                    </div>
                  )}

                  {(unapprovedEntries.length > 0 || pendingApprovals.length > 0) && (
                    <div className="card">
                      <div className="card-header"><span className="card-title">Pending Manager Approvals (Warning)</span></div>
                      <div className="dash-table-scroll">
                        <DataTable
                          rows={[
                            ...unapprovedEntries.map((e) => ({
                              _key: `e-${e.PanEntryId}`,
                              Date: e.EntryDate,
                              Source: 'Daily Pan Entry',
                              By: e.SupervisorName || '-',
                              Status: e.ApprovalStatus || 'SUBMITTED',
                            })),
                            ...pendingApprovals.map((a) => ({
                              _key: `a-${a.ApprovalId}`,
                              Date: a.SubmittedAt,
                              Source: a.ModuleName,
                              By: '-',
                              Status: a.CurrentStatus,
                            })),
                          ]}
                          keyField="_key"
                          columns={[
                            { key: 'Date', label: 'Date', render: (r) => formatDate(r.Date) },
                            { key: 'Source', label: 'Module / Entry' },
                            { key: 'By', label: 'Supervisor' },
                            { key: 'Status', label: 'Approval Status', render: (r) => <StatusBadge status={r.Status} /> },
                          ]}
                        />
                      </div>
                    </div>
                  )}

                  {maintIssues.length > 0 && (
                    <div className="card">
                      <div className="card-header"><span className="card-title">Machinery Maintenance / Breakdown (Warning)</span></div>
                      <div className="dash-table-scroll">
                        <DataTable
                          rows={maintIssues}
                          columns={[
                            { key: 'EventDate', label: 'Date', render: (r) => formatDate(r.EventDate) },
                            { key: 'IssueType', label: 'Type' },
                            { key: 'Details', label: 'Issue' },
                            { key: 'Status', label: 'Status', render: (r) => <StatusBadge status={r.Status} /> },
                          ]}
                        />
                      </div>
                    </div>
                  )}

                  {(() => {
                    const photoEntries = (panDetailData?.dailyEntries || []).filter(
                      (e) => e.DensityPhotoUrl || e.TemperaturePhotoUrl
                    );
                    if (photoEntries.length === 0) return null;
                    return (
                      <div className="card">
                        <div className="card-header"><span className="card-title">Daily Entry Photos (Density &amp; Site Evidence)</span></div>
                        <div className="dash-table-scroll">
                          <DataTable
                            keyField="PanEntryId"
                            rows={photoEntries}
                            columns={[
                              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
                              { key: 'CurrentDegree', label: 'Density (°Bé)', render: (r) => (r.CurrentDegree != null ? `${r.CurrentDegree}°Bé` : '-') },
                              {
                                key: 'DensityPhotoUrl',
                                label: 'Density Photo',
                                render: (r) => r.DensityPhotoUrl ? (
                                  <a href={r.DensityPhotoUrl} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <img src={r.DensityPhotoUrl} alt="Density" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} />
                                    <span>View</span>
                                  </a>
                                ) : '-',
                              },
                              {
                                key: 'TemperaturePhotoUrl',
                                label: 'Site / Temp Photo',
                                render: (r) => r.TemperaturePhotoUrl ? (
                                  <a href={r.TemperaturePhotoUrl} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <img src={r.TemperaturePhotoUrl} alt="Site" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} />
                                    <span>View</span>
                                  </a>
                                ) : '-',
                              },
                              { key: 'SupervisorName', label: 'Supervisor', render: (r) => r.SupervisorName || '-' },
                            ]}
                          />
                        </div>
                      </div>
                    );
                  })()}

                  <PipeInspectionCard
                    title={`${inspectedPan.PanNumber} — Monthly Pipe Details`}
                    rows={panPipes}
                    showPanColumn={false}
                  />
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
});

export default DashboardAreaPlotSection;
