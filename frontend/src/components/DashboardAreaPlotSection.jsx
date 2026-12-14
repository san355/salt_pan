import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Grid, Layers, MapPin } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import Modal from './Modal';
import DataTable from './DataTable';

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

export default function DashboardAreaPlotSection() {
  const { toast } = useToast();

  const [plots, setPlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Modal 1: Plots of selected Area
  const [selectedArea, setSelectedArea] = useState(null);
  // Modal 2: Virtual Grid of selected Plot
  const [selectedPlot, setSelectedPlot] = useState(null);
  const [plotPans, setPlotPans] = useState([]);
  const [pansLoading, setPansLoading] = useState(false);

  useEffect(() => {
    let active = true;
    axiosClient
      .get('/location-plots/pan-data')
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
  }, []);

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
          plots: [],
        };
      }
      const grp = map[code];
      grp.plotCount += 1;
      grp.patthyCount += Number(pl.PatthyCount || 0);
      grp.theppamCount += Number(pl.TheppamCount || 0);
      grp.plots.push(pl);
    }
    return Object.values(map);
  }, [plots]);

  const openPlotVirtualGrid = async (plot) => {
    setSelectedPlot(plot);
    setPansLoading(true);
    setPlotPans([]);
    try {
      const res = await axiosClient.get(`/location-plots/grid?sectionId=${plot.PlotId}&limit=500`);
      setPlotPans(res.data?.data?.rows || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setPansLoading(false);
    }
  };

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
            <MapPin size={16} /> Areas, Plots &amp; Virtual Saltpan Layout
          </div>
        </div>
      </div>

      {/* 1. All Area List Card */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title"><Layers size={15} /> All Areas ({areas.length})</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
            Click an area to view its plots &amp; virtual pan grid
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
              {areas.map((a) => (
                <button
                  key={a.areaCode}
                  type="button"
                  className="dash-area-tile"
                  onClick={() => setSelectedArea(a)}
                >
                  <div className="dash-area-tile-top">
                    <span className="dash-area-code">{a.areaCode}</span>
                    <span className="dash-area-badge">{a.plotCount} {a.plotCount === 1 ? 'Plot' : 'Plots'}</span>
                  </div>
                  <div className="dash-area-sub">
                    <span>Pathi: <strong>{a.patthyCount}</strong></span>
                    <span>Thippam: <strong>{a.theppamCount}</strong></span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 2. Plot-wise and Area-wise Cards */}
      <div className="grid-2 mb-4">
        <div className="card">
          <div className="card-header">
            <span className="card-title"><Grid size={15} /> Plot-wise Details ({plots.length})</span>
          </div>
          <div className="dash-table-scroll">
            <DataTable
              keyField="PlotId"
              rows={plots}
              emptyMessage="No plots available."
              columns={[
                { key: 'LocationCode', label: 'Area' },
                {
                  key: 'PlotName',
                  label: 'Plot',
                  render: (r) => (
                    <button
                      type="button"
                      className="dash-link-btn"
                      onClick={() => openPlotVirtualGrid(r)}
                    >
                      {r.PlotName}
                    </button>
                  ),
                },
                { key: 'PatthyCount', label: 'Pathi', align: 'right', render: (r) => r.PatthyCount ?? 0 },
                { key: 'TheppamCount', label: 'Thippam', align: 'right', render: (r) => r.TheppamCount ?? 0 },
                {
                  key: 'TotalPans',
                  label: 'Total',
                  align: 'right',
                  render: (r) => Number(r.PatthyCount || 0) + Number(r.TheppamCount || 0),
                },
              ]}
            />
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="card-title"><Layers size={15} /> Area-wise Details ({areas.length})</span>
          </div>
          <div className="dash-table-scroll">
            <DataTable
              keyField="areaCode"
              rows={areas}
              emptyMessage="No areas available."
              columns={[
                {
                  key: 'areaCode',
                  label: 'Area',
                  render: (r) => (
                    <button
                      type="button"
                      className="dash-link-btn"
                      onClick={() => setSelectedArea(r)}
                    >
                      {r.areaCode}
                    </button>
                  ),
                },
                { key: 'plotCount', label: 'Plots', align: 'right' },
                { key: 'patthyCount', label: 'Pathi', align: 'right' },
                { key: 'theppamCount', label: 'Thippam', align: 'right' },
                {
                  key: 'totalPans',
                  label: 'Total',
                  align: 'right',
                  render: (r) => r.patthyCount + r.theppamCount,
                },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Modal 1: Plots inside Selected Area */}
      <Modal
        isOpen={Boolean(selectedArea) && !selectedPlot}
        onClose={() => setSelectedArea(null)}
        title={selectedArea ? `${selectedArea.areaCode} — Plots (${selectedArea.plotCount})` : 'Plots'}
      >
        {selectedArea && (
          <div className="dash-plot-grid">
            {selectedArea.plots.map((pl) => (
              <button
                key={pl.PlotId}
                type="button"
                className="dash-plot-tile"
                onClick={() => openPlotVirtualGrid(pl)}
              >
                <div className="dash-plot-name">{pl.PlotName}</div>
                <div className="dash-plot-counts">
                  <span>Pathi: <strong>{pl.PatthyCount ?? 0}</strong></span>
                  <span>Thippam: <strong>{pl.TheppamCount ?? 0}</strong></span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Modal>

      {/* Modal 2: Virtual Blueprint Grid (Patthy & Theppam Names Only) */}
      <Modal
        isOpen={Boolean(selectedPlot)}
        onClose={() => { setSelectedPlot(null); setPlotPans([]); }}
        title={
          selectedPlot
            ? `${selectedPlot.LocationCode} — ${selectedPlot.PlotName} (Virtual Grid)`
            : 'Virtual Grid'
        }
        wide
      >
        <div className="space-y-3">
          {selectedArea && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => { setSelectedPlot(null); setPlotPans([]); }}
            >
              <ArrowLeft size={14} /> Back to {selectedArea.areaCode} Plots
            </button>
          )}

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
      </Modal>
    </div>
  );
}
