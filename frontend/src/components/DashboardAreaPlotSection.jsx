import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import {
  ArrowLeft, Award, BarChart3, Factory, Layers, MapPin, TrendingUp,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import Modal from './Modal';
import DataTable from './DataTable';
import KpiCard from './KpiCard';
import { formatNumber } from '../utils/formatters';

// Pair Patthy into [left(odd), right(even)] rows ordered top-down (SP1/SP2 near 24° Tail)
function buildPatthyRows(patthyList) {
  const rows = [];
  for (let i = 0; i < patthyList.length; i += 2) {
    rows.push({
      rowIndex: i / 2,
      left: patthyList[i],
      right: patthyList[i + 1] || null,
    });
  }
  return rows.reverse();
}

// Group Theppam in 4-column serpentine rows ordered top-down (Head at bottom, Tail at top)
function buildTheppamRows(theppamList) {
  const rows = [];
  for (let i = 0; i < theppamList.length; i += 4) {
    const chunkIdx = Math.floor(i / 4);
    const slice = theppamList.slice(i, i + 4);
    const isEvenRow = chunkIdx % 2 === 0;
    rows.push({
      chunkIdx,
      cells: isEvenRow ? slice : [...slice].reverse(),
    });
  }
  return rows.reverse();
}

function BiChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const item = payload[0]?.payload;
  if (!item) return null;
  return (
    <div
      style={{
        background: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: 8,
        padding: '8px 10px',
        fontSize: 12,
        boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
      }}
    >
      <div style={{ fontWeight: 700, color: '#0f2942', marginBottom: 3 }}>{item.name}</div>
      <div>Production: <strong>{formatNumber(item.saltMT, 2)} MT</strong></div>
      <div>Share: <strong>{formatNumber(item.pct, 1)}%</strong></div>
      {item.tag && (
        <div style={{ marginTop: 2, fontWeight: 700, color: item.tag === 'MAX' ? '#0d9488' : '#dc2626' }}>
          {item.tag === 'MAX' ? 'Highest (Max %)' : 'Lowest (Min %)'}
        </div>
      )}
    </div>
  );
}

const DashboardAreaPlotSection = forwardRef(function DashboardAreaPlotSection(
  { startDate = null, endDate = null },
  ref
) {
  const { toast } = useToast();

  const [plots, setPlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Active Area for inline BI chart + Plots Popup Modal
  const [focusedAreaCode, setFocusedAreaCode] = useState(null);
  const [areaModalOpen, setAreaModalOpen] = useState(false);

  // Selected Plot for Production Details + Virtual Grid Popup Modal
  const [selectedPlot, setSelectedPlot] = useState(null);
  const [plotPans, setPlotPans] = useState([]);
  const [pansLoading, setPansLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    const qs = params.toString() ? `?${params.toString()}` : '';

    axiosClient
      .get(`/location-plots/pan-data${qs}`)
      .then((res) => {
        if (!active) return;
        setPlots(res.data?.data || []);
        setError('');
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [startDate, endDate]);

  // Build Area aggregations from live SQL plots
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
      grp.plots.push(pl);
    }
    return Object.values(map);
  }, [plots]);

  // Compute Area-wise Min, Max & Percentage share across all Areas
  const areaChartMeta = useMemo(() => {
    if (!areas.length) {
      return { totalSaltMT: 0, rows: [], minArea: null, maxArea: null };
    }
    const totalSaltMT = areas.reduce((sum, a) => sum + Number(a.saltMT || 0), 0);
    let maxVal = -Infinity;
    let minVal = Infinity;
    for (const a of areas) {
      const val = Number(a.saltMT || 0);
      if (val > maxVal) maxVal = val;
      if (val < minVal) minVal = val;
    }
    const rows = areas.map((a) => {
      const val = Number(a.saltMT || 0);
      const pct = totalSaltMT > 0 ? Number(((val / totalSaltMT) * 100).toFixed(1)) : 0;
      const isMax = val === maxVal && maxVal > 0;
      const isMin = !isMax && val === minVal;
      return {
        ...a,
        name: a.areaCode,
        pct,
        tag: isMax ? 'MAX' : isMin ? 'MIN' : null,
      };
    });
    const maxArea = rows.reduce((best, cur) => (cur.saltMT > (best?.saltMT ?? -1) ? cur : best), rows[0]);
    const minArea = rows.reduce((best, cur) => (cur.saltMT < (best?.saltMT ?? Infinity) ? cur : best), rows[0]);
    return { totalSaltMT, rows, minArea, maxArea };
  }, [areas]);

  const activeArea = useMemo(() => {
    if (!focusedAreaCode) return null;
    const found = areaChartMeta.rows.find((a) => a.areaCode === focusedAreaCode);
    if (found) return found;
    return {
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
    };
  }, [focusedAreaCode, areaChartMeta.rows]);

  // Compute Plot-wise Min, Max & Percentage share within the selected Area
  const plotChartMeta = useMemo(() => {
    const areaPlots = activeArea?.plots || [];
    if (!areaPlots.length) {
      return { totalAreaSaltMT: 0, rows: [], minPlot: null, maxPlot: null };
    }
    const totalAreaSaltMT = areaPlots.reduce((sum, p) => sum + Number(p.SaltMT || 0), 0);
    let maxVal = -Infinity;
    let minVal = Infinity;
    for (const p of areaPlots) {
      const val = Number(p.SaltMT || 0);
      if (val > maxVal) maxVal = val;
      if (val < minVal) minVal = val;
    }
    const rows = areaPlots.map((p) => {
      const val = Number(p.SaltMT || 0);
      const pct = totalAreaSaltMT > 0 ? Number(((val / totalAreaSaltMT) * 100).toFixed(1)) : 0;
      const isMax = val === maxVal && maxVal > 0;
      const isMin = !isMax && val === minVal;
      return {
        ...p,
        name: p.PlotName,
        saltMT: val,
        pct,
        tag: isMax ? 'MAX' : isMin ? 'MIN' : null,
      };
    });
    const maxPlot = rows.reduce((best, cur) => (cur.saltMT > (best?.saltMT ?? -1) ? cur : best), rows[0]);
    const minPlot = rows.reduce((best, cur) => (cur.saltMT < (best?.saltMT ?? Infinity) ? cur : best), rows[0]);
    return { totalAreaSaltMT, rows, minPlot, maxPlot };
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
  }));

  const patthyList = useMemo(
    () => plotPans.filter((p) => p.PanCategory !== 'THEPPAM'),
    [plotPans]
  );
  const theppamList = useMemo(
    () => plotPans.filter((p) => p.PanCategory === 'THEPPAM'),
    [plotPans]
  );
  const patthyRows = useMemo(() => buildPatthyRows(patthyList), [patthyList]);
  const theppamRows = useMemo(() => buildTheppamRows(theppamList), [theppamList]);

  // Pan-level production breakdown for the clicked Plot
  const plotProductionSummary = useMemo(() => {
    const panSaltSum = plotPans.reduce((s, p) => s + Number(p.TotalSaltMT || 0), 0);
    const panHarvestSum = plotPans.reduce((s, p) => s + Number(p.TotalHarvestedMT || 0), 0);
    const panGypsumSum = plotPans.reduce((s, p) => s + Number(p.TotalGypsumMT || 0), 0);
    const totalSaltMT = Math.max(Number(selectedPlot?.SaltMT || 0), panSaltSum);
    const totalHarvestedMT = Math.max(Number(selectedPlot?.HarvestedMT || 0), panHarvestSum);
    const totalGypsumMT = Math.max(Number(selectedPlot?.GypsumMT || 0), panGypsumSum);
    const acres = Number(selectedPlot?.AreaAcres || 0);
    const avgPerAcre = acres > 0 ? totalSaltMT / acres : 0;
    const areaSalt = Number(activeArea?.saltMT || 0);
    const shareOfAreaPct = areaSalt > 0 ? (totalSaltMT / areaSalt) * 100 : 0;

    const sortedPans = [...plotPans]
      .map((p) => ({
        ...p,
        salt: Number(p.TotalSaltMT || 0),
        harvested: Number(p.TotalHarvestedMT || 0),
        gypsum: Number(p.TotalGypsumMT || 0),
        sharePct: totalSaltMT > 0 ? (Number(p.TotalSaltMT || 0) / totalSaltMT) * 100 : 0,
      }))
      .sort((a, b) => b.salt - a.salt || a.SaltpanId - b.SaltpanId);

    const topPan = sortedPans.find((p) => p.salt > 0) || null;
    return {
      totalSaltMT,
      totalHarvestedMT,
      totalGypsumMT,
      acres,
      avgPerAcre,
      shareOfAreaPct,
      sortedPans,
      topPan,
    };
  }, [plotPans, selectedPlot, activeArea]);

  const renderNameOnlyCell = (pan, isPatthy) => {
    if (!pan) return <div className="bp-cell-empty" />;
    const displayName = pan.PanName || pan.PanNumber;
    return (
      <div
        key={pan.SaltpanId}
        className={`bp-pan-cell bp-name-only ${isPatthy ? 'bp-name-patthy' : 'bp-name-theppam'}`}
        title={displayName}
      >
        <span className="bp-name-only-text">{displayName}</span>
      </div>
    );
  };

  return (
    <div className="mb-4">
      <div className="md-section-header">
        <div>
          <div className="md-section-title">
            <MapPin size={16} /> Areas, BI Production Analytics &amp; Virtual Saltpan Layout
          </div>
        </div>
      </div>

      {/* All Area List Card */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title"><Layers size={15} /> All Areas ({areas.length})</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
            Click an area to view Min/Max % BI charts &amp; plots
          </span>
        </div>
        <div className="card-body">
          {loading ? (
            <div className="state-box-sm">Loading areas...</div>
          ) : error ? (
            <div className="alert-banner danger">{error}</div>
          ) : areas.length === 0 ? (
            <div className="state-box-sm">No areas configured yet.</div>
          ) : (
            <div className="dash-area-grid">
              {areaChartMeta.rows.map((a) => (
                <button
                  key={a.areaCode}
                  type="button"
                  className={`dash-area-tile ${focusedAreaCode === a.areaCode ? 'is-active' : ''}`}
                  onClick={() => handleOpenArea(a.areaCode)}
                >
                  <div className="dash-area-tile-top">
                    <span className="dash-area-code">{a.areaCode}</span>
                    <span className="dash-area-badge">{a.plotCount} {a.plotCount === 1 ? 'Plot' : 'Plots'}</span>
                  </div>
                  <div className="dash-area-sub">
                    <span>Pathi: <strong>{a.patthyCount}</strong></span>
                    <span>Thippam: <strong>{a.theppamCount}</strong></span>
                  </div>
                  <div className="dash-area-sub">
                    <span>Salt: <strong>{formatNumber(a.saltMT, 2)} MT</strong></span>
                    <span><strong>{a.pct}%</strong></span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inline Area Min/Max % BI Chart shown when a particular area is clicked */}
      {activeArea && (
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">
              <BarChart3 size={15} /> Area BI Chart (Min, Max &amp; Share %) — Selected: {activeArea.areaCode} ({activeArea.pct}%)
            </span>
            <div className="flex-gap">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setAreaModalOpen(true)}
              >
                Open {activeArea.areaCode} Plots &amp; Chart
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setFocusedAreaCode(null)}
              >
                Close Chart
              </button>
            </div>
          </div>
          <div className="card-body">
            <div className="bi-minmax-strip mb-3">
              {areaChartMeta.minArea && (
                <div className="bi-pill is-min">
                  <span>Min Area:</span>
                  <strong>{areaChartMeta.minArea.areaCode} — {areaChartMeta.minArea.pct}% ({formatNumber(areaChartMeta.minArea.saltMT, 2)} MT)</strong>
                </div>
              )}
              {areaChartMeta.maxArea && (
                <div className="bi-pill is-max">
                  <span>Max Area (Highest Production):</span>
                  <strong>{areaChartMeta.maxArea.areaCode} — {areaChartMeta.maxArea.pct}% ({formatNumber(areaChartMeta.maxArea.saltMT, 2)} MT)</strong>
                </div>
              )}
              <div className="bi-pill is-sel">
                <span>Selected ({activeArea.areaCode}):</span>
                <strong>{activeArea.pct}% ({formatNumber(activeArea.saltMT, 2)} MT)</strong>
              </div>
            </div>
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={areaChartMeta.rows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis unit="%" />
                  <Tooltip content={<BiChartTooltip />} />
                  <Bar dataKey="pct" name="Area Share (%)">
                    {areaChartMeta.rows.map((entry) => {
                      const fill = entry.areaCode === activeArea.areaCode
                        ? '#0f2942'
                        : entry.tag === 'MAX'
                          ? '#0d9488'
                          : entry.tag === 'MIN'
                            ? '#dc2626'
                            : '#94a3b8';
                      return <Cell key={entry.areaCode} fill={fill} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Modal 1: Area BI Chart + Plot Min/Max BI Chart + Plots inside Selected Area */}
      <Modal
        isOpen={areaModalOpen && Boolean(activeArea) && !selectedPlot}
        onClose={() => setAreaModalOpen(false)}
        title={activeArea ? `${activeArea.areaCode} — Area & Plot BI Charts + Plots (${activeArea.plotCount})` : 'Area Plots'}
        wide
      >
        {activeArea && (
          <div className="space-y-4">
            {/* Dual BI Charts: Area Min/Max % + Plot Min/Max % */}
            <div className="grid-2">
              <div className="card">
                <div className="card-header">
                  <span className="card-title"><BarChart3 size={14} /> Area Chart (Min / Max %)</span>
                </div>
                <div className="card-body">
                  <div className="bi-minmax-strip mb-2">
                    {areaChartMeta.minArea && (
                      <div className="bi-pill is-min">
                        Min: <strong>{areaChartMeta.minArea.areaCode} ({areaChartMeta.minArea.pct}%)</strong>
                      </div>
                    )}
                    {areaChartMeta.maxArea && (
                      <div className="bi-pill is-max">
                        Max: <strong>{areaChartMeta.maxArea.areaCode} ({areaChartMeta.maxArea.pct}%)</strong>
                      </div>
                    )}
                  </div>
                  <div style={{ width: '100%', height: 200 }}>
                    <ResponsiveContainer>
                      <BarChart data={areaChartMeta.rows}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis unit="%" tick={{ fontSize: 11 }} />
                        <Tooltip content={<BiChartTooltip />} />
                        <Bar dataKey="pct" name="Area %">
                          {areaChartMeta.rows.map((entry) => {
                            const fill = entry.areaCode === activeArea.areaCode
                              ? '#0f2942'
                              : entry.tag === 'MAX'
                                ? '#0d9488'
                                : entry.tag === 'MIN'
                                  ? '#dc2626'
                                  : '#94a3b8';
                            return <Cell key={entry.areaCode} fill={fill} />;
                          })}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <span className="card-title"><TrendingUp size={14} /> {activeArea.areaCode} Plots Chart (Min / Max %)</span>
                </div>
                <div className="card-body">
                  <div className="bi-minmax-strip mb-2">
                    {plotChartMeta.minPlot && (
                      <div className="bi-pill is-min">
                        Min: <strong>{plotChartMeta.minPlot.PlotName} ({plotChartMeta.minPlot.pct}%)</strong>
                      </div>
                    )}
                    {plotChartMeta.maxPlot && (
                      <div className="bi-pill is-max">
                        Max: <strong>{plotChartMeta.maxPlot.PlotName} ({plotChartMeta.maxPlot.pct}%)</strong>
                      </div>
                    )}
                  </div>
                  {plotChartMeta.rows.length === 0 ? (
                    <div className="state-box-sm">No plots in this area.</div>
                  ) : (
                    <div style={{ width: '100%', height: 200 }}>
                      <ResponsiveContainer>
                        <BarChart data={plotChartMeta.rows}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                          <YAxis unit="%" tick={{ fontSize: 11 }} />
                          <Tooltip content={<BiChartTooltip />} />
                          <Bar dataKey="pct" name="Plot %">
                            {plotChartMeta.rows.map((entry) => {
                              const fill = entry.tag === 'MAX'
                                ? '#0d9488'
                                : entry.tag === 'MIN'
                                  ? '#dc2626'
                                  : '#0f2942';
                              return <Cell key={entry.PlotId} fill={fill} />;
                            })}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Clickable Plot Cards */}
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                Click a Plot to view Production Details, Top Producer Alert &amp; Virtual Pan Grid:
              </div>
              {plotChartMeta.rows.length === 0 ? (
                <div className="state-box-sm">No plots found for this area.</div>
              ) : (
                <div className="dash-plot-grid">
                  {plotChartMeta.rows.map((pl) => (
                    <button
                      key={pl.PlotId}
                      type="button"
                      className="dash-plot-tile"
                      onClick={() => openPlotDetailsModal(pl)}
                    >
                      <div className="dash-area-tile-top">
                        <span className="dash-plot-name">{pl.PlotName}</span>
                        {pl.tag === 'MAX' && (
                          <span className="dash-area-badge" style={{ background: '#ccfbf1', color: '#0f766e' }}>
                            Max {pl.pct}%
                          </span>
                        )}
                      </div>
                      <div className="dash-plot-counts">
                        <span>Pathi: <strong>{pl.PatthyCount ?? 0}</strong></span>
                        <span>Thippam: <strong>{pl.TheppamCount ?? 0}</strong></span>
                      </div>
                      <div className="dash-plot-counts">
                        <span>Prod: <strong>{formatNumber(pl.saltMT, 2)} MT</strong></span>
                        <span>Share: <strong>{pl.pct}%</strong></span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal 2: Selected Plot -> "Lot of Production" Message + Production Details + Virtual Grid (Names Only) */}
      <Modal
        isOpen={Boolean(selectedPlot)}
        onClose={() => { setSelectedPlot(null); setPlotPans([]); }}
        title={
          selectedPlot
            ? `${selectedPlot.LocationCode} — ${selectedPlot.PlotName} (Production Details & Virtual Grid)`
            : 'Plot Details'
        }
        wide
      >
        {selectedPlot && (
          <div className="space-y-4">
            {activeArea && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => { setSelectedPlot(null); setPlotPans([]); setAreaModalOpen(true); }}
              >
                <ArrowLeft size={14} /> Back to {activeArea.areaCode} Plots &amp; BI Charts
              </button>
            )}

            {/* Message showing which has a lot of production */}
            <div className="alert-banner success" style={{ alignItems: 'flex-start' }}>
              <Award size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                <div style={{ fontWeight: 800, marginBottom: 2 }}>
                  Highest Production Summary (Which Has Most Production)
                </div>
                {areaChartMeta.maxArea && Number(areaChartMeta.maxArea.saltMT) > 0 ? (
                  <div>
                    Top Area Overall: <strong>{areaChartMeta.maxArea.areaCode}</strong> —{' '}
                    <strong>{formatNumber(areaChartMeta.maxArea.saltMT, 2)} MT</strong> ({areaChartMeta.maxArea.pct}% of total salt production)
                  </div>
                ) : (
                  <div>Top Area Overall: No approved salt production recorded across areas yet.</div>
                )}
                {plotChartMeta.maxPlot && Number(plotChartMeta.maxPlot.saltMT) > 0 ? (
                  <div>
                    Top Plot in {selectedPlot.LocationCode}: <strong>{plotChartMeta.maxPlot.PlotName}</strong> —{' '}
                    <strong>{formatNumber(plotChartMeta.maxPlot.saltMT, 2)} MT</strong> ({plotChartMeta.maxPlot.pct}% of area)
                    {Number(plotChartMeta.maxPlot.PlotId) === Number(selectedPlot.PlotId) && ' — This plot has the highest production in the area!'}
                  </div>
                ) : (
                  <div>Top Plot in {selectedPlot.LocationCode}: No production recorded in this area&apos;s plots yet.</div>
                )}
                {plotProductionSummary.topPan ? (
                  <div>
                    Top Pan in {selectedPlot.PlotName}:{' '}
                    <strong>{plotProductionSummary.topPan.PanName || plotProductionSummary.topPan.PanNumber}</strong> —{' '}
                    <strong>{formatNumber(plotProductionSummary.topPan.salt, 2)} MT</strong> ({formatNumber(plotProductionSummary.topPan.sharePct, 1)}% of plot)
                  </div>
                ) : (
                  <div>Top Pan in {selectedPlot.PlotName}: No individual pan production recorded yet.</div>
                )}
              </div>
            </div>

            {/* Plot Production Details KPIs */}
            <div className="kpi-grid">
              <KpiCard
                label="Plot Salt Production"
                value={`${formatNumber(plotProductionSummary.totalSaltMT, 2)} MT`}
                meta={`${formatNumber(plotProductionSummary.shareOfAreaPct, 1)}% of ${selectedPlot.LocationCode}`}
                icon={Factory}
                variant="teal"
              />
              <KpiCard
                label="Harvested Salt"
                value={`${formatNumber(plotProductionSummary.totalHarvestedMT, 2)} MT`}
                meta={`Gypsum: ${formatNumber(plotProductionSummary.totalGypsumMT, 2)} MT`}
                icon={TrendingUp}
                variant="navy"
              />
              <KpiCard
                label="Area Acres & Yield"
                value={`${formatNumber(plotProductionSummary.acres, 2)} Ac`}
                meta={`Avg: ${formatNumber(plotProductionSummary.avgPerAcre, 2)} MT / Acre`}
                icon={MapPin}
              />
              <KpiCard
                label="Patthy & Theppam"
                value={`${selectedPlot.PatthyCount ?? patthyList.length} / ${selectedPlot.TheppamCount ?? theppamList.length}`}
                meta={`Total ${Number(selectedPlot.PatthyCount ?? patthyList.length) + Number(selectedPlot.TheppamCount ?? theppamList.length)} pans`}
                icon={Layers}
              />
            </div>

            {/* Virtual Blueprint Grid (Patthy & Theppam Names Only) */}
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
                Virtual Grid (Patthy &amp; Theppam Names Only)
              </div>
              {pansLoading ? (
                <div className="state-box-sm">Loading virtual saltpan layout...</div>
              ) : plotPans.length === 0 ? (
                <div className="state-box-sm">No Patthy or Theppam pans found for this plot.</div>
              ) : (
                <div className="bp-plot-frame">
                  <div className="bp-path-top">PATH</div>
                  <div className="bp-perimeter-body">
                    <div className="bp-path-side">
                      <span>P</span><span>A</span><span>T</span><span>H</span>
                    </div>

                    <div className="bp-inner-field">
                      {patthyRows.length > 0 && (
                        <div className="bp-patthy-zone">
                          <div className="bp-patthy-rows">
                            {patthyRows.map((row) => (
                              <div key={row.rowIndex} className="bp-patthy-row">
                                <div className="bp-heap-box">Heap</div>
                                {renderNameOnlyCell(row.left, true)}
                                <div className="bp-center-channel">C</div>
                                {renderNameOnlyCell(row.right, true)}
                                <div className="bp-heap-box">Heap</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {patthyRows.length > 0 && theppamRows.length > 0 && (
                        <div className="bp-tail-divider">
                          <span>24° Bé Tail Entry</span>
                        </div>
                      )}

                      {theppamRows.length > 0 && (
                        <div className="bp-theppam-zone">
                          <div className="bp-theppam-rows">
                            {theppamRows.map((row) => (
                              <div key={row.chunkIdx} className="bp-theppam-row">
                                {row.cells.map((pan) => renderNameOnlyCell(pan, false))}
                                {Array.from({ length: Math.max(0, 4 - row.cells.length) }).map((_, idx) => (
                                  <div key={`pad-${idx}`} className="bp-cell-empty" />
                                ))}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="bp-path-side">
                      <span>P</span><span>A</span><span>T</span><span>H</span>
                    </div>
                  </div>
                  <div className="bp-path-bottom">
                    <span>Motor Line</span>
                    <span>PATH</span>
                    <span>ENTRY</span>
                  </div>
                </div>
              )}
            </div>

            {/* Plot Pan-wise Production Details Table */}
            <div className="card">
              <div className="card-header">
                <span className="card-title"><Factory size={14} /> Plot Production Breakdown</span>
              </div>
              <div className="dash-table-scroll">
                <DataTable
                  keyField="SaltpanId"
                  rows={plotProductionSummary.sortedPans}
                  emptyMessage="No pans found in this plot."
                  columns={[
                    {
                      key: 'PanName',
                      label: 'Pan Name',
                      render: (r) => (
                        <span>
                          <strong>{r.PanName || r.PanNumber}</strong>
                          {plotProductionSummary.topPan && r.SaltpanId === plotProductionSummary.topPan.SaltpanId && (
                            <span className="dash-area-badge" style={{ marginLeft: 6, background: '#ccfbf1', color: '#0f766e' }}>
                              Highest
                            </span>
                          )}
                        </span>
                      ),
                    },
                    {
                      key: 'PanCategory',
                      label: 'Type',
                      render: (r) => (r.PanCategory === 'THEPPAM' ? 'Thippam' : 'Pathi'),
                    },
                    {
                      key: 'salt',
                      label: 'Salt (MT)',
                      align: 'right',
                      render: (r) => formatNumber(r.salt, 2),
                    },
                    {
                      key: 'harvested',
                      label: 'Harvested (MT)',
                      align: 'right',
                      render: (r) => formatNumber(r.harvested, 2),
                    },
                    {
                      key: 'gypsum',
                      label: 'Gypsum (MT)',
                      align: 'right',
                      render: (r) => formatNumber(r.gypsum, 2),
                    },
                    {
                      key: 'sharePct',
                      label: 'Share %',
                      align: 'right',
                      render: (r) => `${formatNumber(r.sharePct, 1)}%`,
                    },
                  ]}
                />
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
});

export default DashboardAreaPlotSection;
