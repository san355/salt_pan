import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import {
  ArrowLeft, Factory, Layers, MapPin, PieChart as PieChartIcon, TrendingUp,
} from 'lucide-react';
import {
  Cell, Pie, PieChart, ResponsiveContainer, Tooltip,
} from 'recharts';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import Modal from './Modal';
import DataTable from './DataTable';
import KpiCard from './KpiCard';
import { formatNumber } from '../utils/formatters';

const DONUT_COLORS = [
  '#2563eb', '#10b981', '#f59e0b', '#ef4444', '#0d9488',
  '#6366f1', '#ec4899', '#14b8a6', '#8b5cf6', '#f97316',
];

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

function DonutTooltip({ active, payload }) {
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
      <div>Salt Production: <strong>{formatNumber(item.saltMT, 2)} MT</strong></div>
      <div>Share: <strong>{formatNumber(item.pct, 1)}%</strong></div>
    </div>
  );
}

function ProductionDonutCard({ title, centerValue, centerLabel, data, selectedName, onSelect }) {
  const hasProduction = data.some((d) => Number(d.saltMT || 0) > 0);
  const chartData = useMemo(
    () =>
      data.map((d, idx) => ({
        ...d,
        chartValue: hasProduction ? Math.max(Number(d.saltMT || 0), 0.0001) : 1,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
      })),
    [data, hasProduction]
  );

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title"><PieChartIcon size={15} /> {title}</span>
      </div>
      <div className="card-body">
        {chartData.length === 0 ? (
          <div className="state-box-sm">No data available.</div>
        ) : (
          <div className="donut-overview-wrap">
            <div className="donut-chart-holder">
              <ResponsiveContainer width="100%" height={190}>
                <PieChart>
                  <Pie
                    data={chartData}
                    dataKey="chartValue"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={76}
                    paddingAngle={2}
                    onClick={(entry) => onSelect && onSelect(entry)}
                    style={{ cursor: onSelect ? 'pointer' : 'default' }}
                  >
                    {chartData.map((entry) => {
                      const isSel = selectedName && entry.name === selectedName;
                      return (
                        <Cell
                          key={entry.name}
                          fill={hasProduction ? entry.color : '#cbd5e1'}
                          stroke={isSel ? '#0f2942' : '#ffffff'}
                          strokeWidth={isSel ? 3 : 1.5}
                          opacity={!selectedName || isSel ? 1 : 0.65}
                        />
                      );
                    })}
                  </Pie>
                  <Tooltip content={<DonutTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-center-label">
                <div className="donut-center-val">{centerValue}</div>
                <div className="donut-center-sub">{centerLabel}</div>
              </div>
            </div>

            <div className="donut-legend-list">
              {chartData.map((entry) => {
                const isSel = selectedName && entry.name === selectedName;
                return (
                  <button
                    key={entry.name}
                    type="button"
                    className={`donut-legend-row ${isSel ? 'is-selected' : ''}`}
                    onClick={() => onSelect && onSelect(entry)}
                  >
                    <span className="donut-legend-left">
                      <span
                        className="donut-legend-dot"
                        style={{ background: hasProduction ? entry.color : '#94a3b8' }}
                      />
                      <span className="donut-legend-name">{entry.name}</span>
                    </span>
                    <span className="donut-legend-val">
                      <strong>{formatNumber(entry.pct, 1)}%</strong> ({formatNumber(entry.saltMT, 1)} MT)
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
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

  // Selected Area for percentage donut charts + Plots popup modal
  const [focusedAreaCode, setFocusedAreaCode] = useState(null);
  const [areaModalOpen, setAreaModalOpen] = useState(false);

  // Selected Plot for Production Details + Virtual Grid popup modal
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
      grp.plots.push(pl);
    }
    return Object.values(map);
  }, [plots]);

  const areaShareData = useMemo(() => {
    const totalSaltMT = areas.reduce((s, a) => s + Number(a.saltMT || 0), 0);
    const rows = areas.map((a) => ({
      ...a,
      name: a.areaCode,
      pct: totalSaltMT > 0 ? Number(((Number(a.saltMT || 0) / totalSaltMT) * 100).toFixed(1)) : 0,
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
        pct: totalAreaSaltMT > 0 ? Number(((saltMT / totalAreaSaltMT) * 100).toFixed(1)) : 0,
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
            <MapPin size={16} /> Areas, Production % &amp; Virtual Saltpan Layout
          </div>
        </div>
      </div>

      {/* All Area List Card */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title"><Layers size={15} /> All Areas ({areas.length})</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
            Click an area to view Area &amp; Plot production % charts and plots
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
              {areaShareData.rows.map((a) => (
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

      {/* Inline Area & Plot Production Percentage Donut Charts when an Area/Plot is chosen */}
      {activeArea && (
        <div className="grid-2 mb-4">
          <ProductionDonutCard
            title="Area-wise Production (%)"
            centerValue={areas.length}
            centerLabel="Areas"
            data={areaShareData.rows}
            selectedName={activeArea.areaCode}
            onSelect={(entry) => handleOpenArea(entry.areaCode)}
          />
          <ProductionDonutCard
            title={`${activeArea.areaCode} — Plot-wise Production (%)`}
            centerValue={plotShareData.rows.length}
            centerLabel="Plots"
            data={plotShareData.rows}
            selectedName={selectedPlot?.PlotName}
            onSelect={(entry) => openPlotDetailsModal(entry)}
          />
        </div>
      )}

      {/* Modal 1: Area & Plot Production Percentage Donut Charts + Plots inside Selected Area */}
      <Modal
        isOpen={areaModalOpen && Boolean(activeArea) && !selectedPlot}
        onClose={() => setAreaModalOpen(false)}
        title={activeArea ? `${activeArea.areaCode} — Area & Plot Production % (${activeArea.plotCount} Plots)` : 'Area Plots'}
        wide
      >
        {activeArea && (
          <div className="space-y-4">
            <div className="grid-2">
              <ProductionDonutCard
                title="Area-wise Production (%)"
                centerValue={areas.length}
                centerLabel="Areas"
                data={areaShareData.rows}
                selectedName={activeArea.areaCode}
                onSelect={(entry) => setFocusedAreaCode(entry.areaCode)}
              />
              <ProductionDonutCard
                title={`${activeArea.areaCode} — Plot-wise Production (%)`}
                centerValue={plotShareData.rows.length}
                centerLabel="Plots"
                data={plotShareData.rows}
                selectedName={selectedPlot?.PlotName}
                onSelect={(entry) => openPlotDetailsModal(entry)}
              />
            </div>

            <div>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                Click a Plot to view Production Details &amp; Virtual Pan Grid:
              </div>
              {plotShareData.rows.length === 0 ? (
                <div className="state-box-sm">No plots found for this area.</div>
              ) : (
                <div className="dash-plot-grid">
                  {plotShareData.rows.map((pl) => (
                    <button
                      key={pl.PlotId}
                      type="button"
                      className="dash-plot-tile"
                      onClick={() => openPlotDetailsModal(pl)}
                    >
                      <div className="dash-area-tile-top">
                        <span className="dash-plot-name">{pl.PlotName}</span>
                        <span className="dash-area-badge">{pl.pct}%</span>
                      </div>
                      <div className="dash-plot-counts">
                        <span>Pathi: <strong>{pl.PatthyCount ?? 0}</strong></span>
                        <span>Thippam: <strong>{pl.TheppamCount ?? 0}</strong></span>
                      </div>
                      <div className="dash-plot-counts">
                        <span>Prod: <strong>{formatNumber(pl.saltMT, 2)} MT</strong></span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal 2: Selected Plot -> Area & Plot Production % + Production Details + Virtual Grid (Names Only) */}
      <Modal
        isOpen={Boolean(selectedPlot)}
        onClose={() => { setSelectedPlot(null); setPlotPans([]); }}
        title={
          selectedPlot
            ? `${selectedPlot.LocationCode} — ${selectedPlot.PlotName} (Production & Virtual Grid)`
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
                <ArrowLeft size={14} /> Back to {activeArea.areaCode} Plots
              </button>
            )}

            {/* Area & Plot Production % Donut Charts */}
            <div className="grid-2">
              <ProductionDonutCard
                title="Area-wise Production (%)"
                centerValue={areas.length}
                centerLabel="Areas"
                data={areaShareData.rows}
                selectedName={selectedPlot.LocationCode}
              />
              <ProductionDonutCard
                title={`${selectedPlot.LocationCode} — Plot-wise Production (%)`}
                centerValue={plotShareData.rows.length}
                centerLabel="Plots"
                data={plotShareData.rows}
                selectedName={selectedPlot.PlotName}
                onSelect={(entry) => openPlotDetailsModal(entry)}
              />
            </div>

            {/* Plot Production Details KPIs + Top Producer Note (no alert box) */}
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
                label="Top Producer"
                value={
                  plotShareData.topPlot && Number(plotShareData.topPlot.saltMT) > 0
                    ? plotShareData.topPlot.PlotName
                    : (areaShareData.topArea && Number(areaShareData.topArea.saltMT) > 0 ? areaShareData.topArea.areaCode : 'No Prod.')
                }
                meta={
                  plotProductionSummary.topPan
                    ? `Pan: ${plotProductionSummary.topPan.PanName || plotProductionSummary.topPan.PanNumber} (${formatNumber(plotProductionSummary.topPan.salt, 2)} MT)`
                    : (areaShareData.topArea && Number(areaShareData.topArea.saltMT) > 0
                      ? `Area Leader: ${areaShareData.topArea.areaCode} (${areaShareData.topArea.pct}%)`
                      : `${selectedPlot.PatthyCount ?? patthyList.length} Pathi · ${selectedPlot.TheppamCount ?? theppamList.length} Thippam`)
                }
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
                      render: (r) => <strong>{r.PanName || r.PanNumber}</strong>,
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
