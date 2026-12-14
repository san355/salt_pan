import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Clock, Droplets, Grid, History,
  Layers, List, MapPin, Mountain, Ruler, Search, Users,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import StatusBadge from '../components/StatusBadge';
import { formatDate, formatDateTime, formatNumber, todayIso } from '../utils/formatters';
import saltProductionImg from '../assets/salt-production.jpg';

const STATUS_META = {
  ACTIVE: { label: 'Active', className: 'aerial-pan-active', pillBg: '#10b981', pillColor: '#ffffff' },
  PENDING: { label: 'Pending', className: 'aerial-pan-pending', pillBg: '#f59e0b', pillColor: '#1f2937' },
  ALERT: { label: 'Alert', className: 'aerial-pan-alert', pillBg: '#fee2e2', pillColor: '#991b1b' },
  COMPLETED: { label: 'Completed', className: 'aerial-pan-completed', pillBg: '#dcfce7', pillColor: '#166534' },
};

// Pair Patthy into [left(odd), right(even)] rows ordered top-down (highest at top, SP1/SP2 near 24° Tail)
function buildPatthyBlueprintRows(patthyList) {
  const rows = [];
  for (let i = 0; i < patthyList.length; i += 2) {
    rows.push({
      rowIndex: i / 2,
      left: patthyList[i],
      leftNum: i + 1,
      right: patthyList[i + 1] || null,
      rightNum: patthyList[i + 1] ? i + 2 : null,
    });
  }
  return rows.reverse();
}

// Group Theppam in 4-column serpentine rows ordered top-down (Tail 24° at top-left, Head 7° R1..R4 at bottom)
function buildTheppamSerpentineRows(theppamList) {
  const rows = [];
  for (let i = 0; i < theppamList.length; i += 4) {
    const chunkIdx = Math.floor(i / 4);
    const slice = theppamList.slice(i, i + 4).map((pan, offset) => ({
      pan,
      seqNum: i + offset + 1,
      isRes1: i + offset < 2,
      isRes2: i + offset >= 2 && i + offset < 4,
    }));
    const isEvenRow = chunkIdx % 2 === 0; // even rows (0,2..) flow left -> right; odd rows (1,3..) flow right -> left
    const ordered = isEvenRow ? slice : [...slice].reverse();
    rows.push({
      chunkIdx,
      flowDir: isEvenRow ? 'LTR' : 'RTL',
      cells: ordered,
    });
  }
  return rows.reverse();
}

export default function SaltPanGridPage() {
  const { toast } = useToast();

  const [viewMode, setViewMode] = useState('map'); // 'map' | 'list'
  const [entryDate, setEntryDate] = useState(todayIso());
  const [area, setArea] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [panCategory, setPanCategory] = useState('ALL'); // ALL | PATTHY | THEPPAM
  const [statusFilter, setStatusFilter] = useState('ALL'); // ALL | ACTIVE | PENDING | ALERT | COMPLETED
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(240);

  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState({
    TotalAreas: 0,
    TotalSections: 0,
    TotalPans: 0,
    ActivePans: 0,
    PendingPans: 0,
    AlertPans: 0,
    CompletedPans: 0,
    PatthyCount: 0,
    TheppamCount: 0,
  });
  const [filterOptions, setFilterOptions] = useState({ areas: [], sections: [] });
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 240, total: 0, totalPages: 1 });

  // Detailed side/modal panel on clicking a pan
  const [selectedPanId, setSelectedPanId] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState(null);
  const [detailTab, setDetailTab] = useState('measurements');

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setSearchQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadGrid = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({
        date: entryDate,
        page: String(page),
        limit: String(limit),
      });
      if (area) p.set('area', area);
      if (sectionId) p.set('sectionId', sectionId);
      if (panCategory !== 'ALL') p.set('panCategory', panCategory);
      if (statusFilter !== 'ALL') p.set('status', statusFilter);
      if (searchQuery) p.set('search', searchQuery);

      const res = await axiosClient.get(`/location-plots/grid?${p.toString()}`);
      const payload = res.data?.data || {};
      setSummary(payload.summary || {});
      setFilterOptions(payload.filters || { areas: [], sections: [] });
      setRows(payload.rows || []);
      setPagination(payload.pagination || { page: 1, limit, total: 0, totalPages: 1 });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [entryDate, area, sectionId, panCategory, statusFilter, searchQuery, page, limit, toast]);

  useEffect(() => { loadGrid(); }, [loadGrid]);

  const openPanDetail = async (pan) => {
    setSelectedPanId(pan.SaltpanId);
    setDetailTab('measurements');
    setDetailLoading(true);
    setDetailData(null);
    try {
      const res = await axiosClient.get(`/location-plots/grid/${pan.SaltpanId}/details`);
      setDetailData(res.data?.data || null);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  };

  // Group current page rows by Area -> Section for aerial rectangular grid display
  const groupedSections = rows.reduce((acc, pan) => {
    const areaKey = pan.AreaId || 'Unassigned Area';
    const sectionKey = `${areaKey}__${pan.SectionId || pan.SectionName || 'General'}`;
    if (!acc[sectionKey]) {
      acc[sectionKey] = {
        key: sectionKey,
        areaId: areaKey,
        sectionName: pan.SectionName || 'General',
        pans: [],
      };
    }
    acc[sectionKey].pans.push(pan);
    return acc;
  }, {});

  const visibleSections = filterOptions.sections.filter((s) => !area || s.AreaId === area);

  const resetFilters = () => {
    setArea('');
    setSectionId('');
    setPanCategory('ALL');
    setStatusFilter('ALL');
    setSearchInput('');
    setSearchQuery('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        title="Salt Pan Grid Visualization"
        actions={(
          <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
            <input
              type="date"
              className="form-control"
              style={{ width: 'auto' }}
              value={entryDate}
              onChange={(e) => { setPage(1); setEntryDate(e.target.value); }}
            />
          </div>
        )}
      />

      {/* Top Executive Aerial KPI Cards */}
      <div className="aerial-kpi-strip">
        <button type="button" className={`aerial-kpi-card ${statusFilter === 'ALL' ? 'is-selected' : ''}`} onClick={resetFilters}>
          <div className="aerial-kpi-icon" style={{ background: '#eff6ff', color: '#2563eb' }}><MapPin size={20} /></div>
          <div>
            <div className="aerial-kpi-num">{formatNumber(summary.TotalAreas, 0)}</div>
            <div className="aerial-kpi-label">Total Areas ({formatNumber(summary.TotalSections, 0)} Sections)</div>
          </div>
        </button>

        <button type="button" className="aerial-kpi-card" onClick={() => { setStatusFilter('ALL'); setPage(1); }}>
          <div className="aerial-kpi-icon" style={{ background: '#ecfdf5', color: '#059669' }}><Grid size={20} /></div>
          <div>
            <div className="aerial-kpi-num">{formatNumber(summary.TotalPans, 0)}</div>
            <div className="aerial-kpi-label">Total Pans (Pathi {summary.PatthyCount ?? 0} · Thippam {summary.TheppamCount ?? 0})</div>
          </div>
        </button>

        <button type="button" className={`aerial-kpi-card ${statusFilter === 'ACTIVE' ? 'is-selected' : ''}`} onClick={() => { setStatusFilter('ACTIVE'); setPage(1); }}>
          <div className="aerial-kpi-icon" style={{ background: '#fff7ed', color: '#d97706' }}><Mountain size={20} /></div>
          <div>
            <div className="aerial-kpi-num">{formatNumber(summary.ActivePans, 0)}</div>
            <div className="aerial-kpi-label">Active Pans</div>
          </div>
        </button>

        <button type="button" className={`aerial-kpi-card ${statusFilter === 'PENDING' ? 'is-selected' : ''}`} onClick={() => { setStatusFilter('PENDING'); setPage(1); }}>
          <div className="aerial-kpi-icon" style={{ background: '#f0fdf4', color: '#16a34a' }}><Clock size={20} /></div>
          <div>
            <div className="aerial-kpi-num">{formatNumber(summary.PendingPans, 0)}</div>
            <div className="aerial-kpi-label">Pending Audit</div>
          </div>
        </button>

        <button type="button" className={`aerial-kpi-card ${statusFilter === 'ALERT' ? 'is-selected' : ''}`} onClick={() => { setStatusFilter('ALERT'); setPage(1); }}>
          <div className="aerial-kpi-icon" style={{ background: '#fef2f2', color: '#dc2626' }}><AlertTriangle size={20} /></div>
          <div>
            <div className="aerial-kpi-num">{formatNumber(summary.AlertPans, 0)}</div>
            <div className="aerial-kpi-label">Alerts · Completed: {formatNumber(summary.CompletedPans, 0)}</div>
          </div>
        </button>
      </div>

      {/* Controls & Multi-Facet Filter Bar */}
      <div className="card mb-4" style={{ overflow: 'hidden' }}>
        <div
          style={{
            backgroundImage: `linear-gradient(180deg, rgba(15, 41, 66, 0.45) 0%, rgba(15, 41, 66, 0.72) 100%), url(${saltProductionImg})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            padding: '14px 16px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          {/* Map View vs List View */}
          <div className="flex-gap">
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'map' ? 'btn-primary' : 'btn-outline'}`}
              style={viewMode !== 'map' ? { background: 'rgba(255,255,255,0.92)', color: '#0f172a' } : undefined}
              onClick={() => setViewMode('map')}
            >
              <MapPin size={14} /> Map View
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'list' ? 'btn-primary' : 'btn-outline'}`}
              style={viewMode !== 'list' ? { background: 'rgba(255,255,255,0.92)', color: '#0f172a' } : undefined}
              onClick={() => setViewMode('list')}
            >
              <List size={14} /> List View
            </button>
          </div>

          {/* Legend */}
          <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
            {Object.entries(STATUS_META).map(([key, meta]) => (
              <button
                key={key}
                type="button"
                onClick={() => { setStatusFilter(statusFilter === key ? 'ALL' : key); setPage(1); }}
                style={{
                  border: statusFilter === key ? '2px solid #fff' : '1px solid rgba(255,255,255,0.5)',
                  borderRadius: 999,
                  padding: '3px 10px',
                  fontSize: 11.5,
                  fontWeight: 700,
                  background: meta.pillBg,
                  color: meta.pillColor,
                  cursor: 'pointer',
                }}
              >
                {meta.label}
              </button>
            ))}
          </div>
        </div>

        {/* Filter Inputs */}
        <div className="filter-bar" style={{ padding: '12px 16px', marginBottom: 0, borderTop: '1px solid var(--color-border)' }}>
          <div className="form-group">
            <label className="form-label">Area</label>
            <select
              className="form-control"
              value={area}
              onChange={(e) => { setArea(e.target.value); setSectionId(''); setPage(1); }}
            >
              <option value="">All Areas</option>
              {filterOptions.areas.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Section / Plot</label>
            <select
              className="form-control"
              value={sectionId}
              onChange={(e) => { setSectionId(e.target.value); setPage(1); }}
            >
              <option value="">All Sections</option>
              {visibleSections.map((s) => (
                <option key={s.SectionId} value={s.SectionId}>
                  {area ? s.SectionName : `${s.AreaId} — ${s.SectionName}`}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Pathi / Thippam</label>
            <select
              className="form-control"
              value={panCategory}
              onChange={(e) => { setPanCategory(e.target.value); setPage(1); }}
            >
              <option value="ALL">All (Pathi + Thippam)</option>
              <option value="PATTHY">Pathi (Patthy)</option>
              <option value="THEPPAM">Thippam (Theppam)</option>
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Status</label>
            <select
              className="form-control"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="PENDING">Pending</option>
              <option value="ALERT">Alert</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </div>

          <div className="form-group" style={{ flex: '1 1 200px' }}>
            <label className="form-label">Search Pan / Area</label>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
              <input
                className="form-control"
                style={{ paddingLeft: 30 }}
                placeholder="Search Pan ID, Area, Section..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Per Page</label>
            <select
              className="form-control"
              value={limit}
              onChange={(e) => { setLimit(Number(e.target.value)); setPage(1); }}
            >
              <option value={120}>120 pans</option>
              <option value={240}>240 pans</option>
              <option value={500}>500 pans</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Content: Aerial Map View OR List View */}
      {loading ? (
        <div className="state-box">Loading Salt Pan Grid from SQL Server...</div>
      ) : rows.length === 0 ? (
        <div className="card">
          <div className="state-box">No salt pans match the selected filters.</div>
        </div>
      ) : viewMode === 'map' ? (
        <div className="space-y-4">
          {Object.values(groupedSections).map((group) => {
            const theppamList = group.pans.filter((p) => p.PanCategory === 'THEPPAM');
            const patthyList = group.pans.filter((p) => p.PanCategory !== 'THEPPAM');
            const patthyRows = buildPatthyBlueprintRows(patthyList);
            const theppamRows = buildTheppamSerpentineRows(theppamList);

            const renderBlueprintCell = (pan, labelCode, extraTag = null, arrowHint = null) => {
              if (!pan) return <div className="bp-cell-empty" />;
              const st = STATUS_META[pan.GridStatus] || STATUS_META.ACTIVE;
              const hasGy = Number(pan.LatestGypsumMT || 0) > 0;
              return (
                <button
                  key={pan.SaltpanId}
                  type="button"
                  onClick={() => openPanDetail(pan)}
                  className={`bp-pan-cell ${st.className}`}
                  title={`${pan.AreaId} · ${pan.SectionName} · ${pan.PanNumber} (${st.label})`}
                >
                  <div className="bp-cell-top">
                    <span className="bp-cell-seq">{labelCode}</span>
                    {extraTag && <span className="bp-cell-res">{extraTag}</span>}
                    <span className="bp-cell-pill" style={{ background: st.pillBg, color: st.pillColor }}>
                      {st.label}
                    </span>
                  </div>
                  <div className="bp-cell-id">
                    {pan.PanNumber}
                    {arrowHint && <span className="bp-cell-arrow"> {arrowHint}</span>}
                  </div>
                  <div className="bp-cell-metrics">
                    <span>{pan.AreaId}</span>
                    <span>
                      {pan.LatestDensityBe != null ? `${pan.LatestDensityBe}°Bé` : ''}
                      {hasGy ? ' · Gy' : ''}
                      {pan.LatestSaltMT != null ? ` · ${pan.LatestSaltMT}MT` : ''}
                    </span>
                  </div>
                </button>
              );
            };

            return (
              <div key={group.key} className="bp-plot-frame">
                {/* Plot Header Bar */}
                <div className="bp-plot-titlebar">
                  <div className="flex-gap">
                    <Layers size={14} />
                    <span>{group.areaId} — {group.sectionName}</span>
                  </div>
                  <span style={{ fontSize: 11.5, opacity: 0.9 }}>
                    Pathi (SP): {patthyList.length} · Condenser/Theppam (R): {theppamList.length}
                  </span>
                </div>

                {/* Outer Perimeter PATH Top */}
                <div className="bp-path-top">PATH (Outer Bund Road)</div>

                <div className="bp-perimeter-body">
                  {/* Left Outer PATH */}
                  <div className="bp-path-side">
                    <span>P</span><span>A</span><span>T</span><span>H</span>
                  </div>

                  {/* Main Inner Saltpan Blueprint */}
                  <div className="bp-inner-field">
                    {/* UPPER ZONE: PATTHY / CRYSTALLIZERS (2 columns + Central Channel + Side Salt Heaps) */}
                    {patthyRows.length > 0 && (
                      <div className="bp-patthy-zone">
                        <div className="bp-zone-caption">
                          <span>CRYSTALLIZERS / PATTHY (SP1–SP{patthyList.length})</span>
                          <span>→ Harvest to Platform</span>
                        </div>
                        <div className="bp-patthy-rows">
                          {patthyRows.map((row) => (
                            <div key={row.rowIndex} className="bp-patthy-row">
                              <div className="bp-heap-box" title="Salt Storage Platform">Heap</div>
                              {renderBlueprintCell(row.left, `SP${row.leftNum}`)}
                              <div className="bp-center-channel" title="Central Brine Feed Channel">C</div>
                              {renderBlueprintCell(row.right, row.rightNum ? `SP${row.rightNum}` : '', null, '→')}
                              <div className="bp-heap-box" title="Salt Harvest Platform">Heap</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* MIDDLE BRINE TRANSFER GATE (24° Bé Tail -> Patthy) */}
                    {patthyRows.length > 0 && theppamRows.length > 0 && (
                      <div className="bp-tail-divider">
                        <span>▲ 24° Bé Tail Entry to Patthy Channel</span>
                        <span>Sluice Gates (o)</span>
                      </div>
                    )}

                    {/* LOWER ZONE: THEPPAM / CONDENSERS + RESERVOIRS (4-Col Serpentine R1 Head 7° -> R16 Tail 24°) */}
                    {theppamRows.length > 0 && (
                      <div className="bp-theppam-zone">
                        <div className="bp-zone-caption">
                          <span>CONDENSERS / THEPPAM (R1 Head 7° → R{theppamList.length} Tail 24°)</span>
                          <span>Serpentine Brine Flow</span>
                        </div>
                        <div className="bp-theppam-rows">
                          {theppamRows.map((row) => (
                            <div key={row.chunkIdx} className="bp-theppam-row">
                              {row.cells.map((cell) => {
                                const resLabel = cell.isRes1 ? 'RES 1' : cell.isRes2 ? 'RES 2' : null;
                                const flowArrow = row.flowDir === 'LTR' ? '→' : '←';
                                return renderBlueprintCell(
                                  cell.pan,
                                  `R${cell.seqNum}`,
                                  resLabel,
                                  flowArrow
                                );
                              })}
                              {Array.from({ length: Math.max(0, 4 - row.cells.length) }).map((_, idx) => (
                                <div key={`pad-${idx}`} className="bp-cell-empty" />
                              ))}
                            </div>
                          ))}
                        </div>
                        {/* Bottom Intake Bar: Motor + 7° Head */}
                        <div className="bp-head-bar">
                          <span className="bp-motor-badge">Motor · Water Intake (7° Head → R1)</span>
                          <span className="bp-res-note">RES 1 (R1–R2) · RES 2 (R3–R4)</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right Outer PATH */}
                  <div className="bp-path-side">
                    <span>P</span><span>A</span><span>T</span><span>H</span>
                  </div>
                </div>

                {/* Bottom Perimeter PATH & Entry */}
                <div className="bp-path-bottom">
                  <span>Motor Line</span>
                  <span>PATH</span>
                  <span>ENTRY ▲</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card">
          <DataTable
            keyField="SaltpanId"
            rows={rows}
            columns={[
              { key: 'AreaId', label: 'Area ID' },
              { key: 'SectionName', label: 'Section' },
              { key: 'PanNumber', label: 'Pan ID', render: (r) => <strong>{r.PanNumber}</strong> },
              {
                key: 'PanCategory',
                label: 'Type',
                render: (r) => (r.PanCategory === 'THEPPAM' ? 'Thippam' : r.PanCategory === 'PATTHY' ? 'Pathi' : r.PanCategory),
              },
              {
                key: 'dims',
                label: 'Dimensions (m)',
                render: (r) => (r.PanWidthM && r.PanHeightM ? `${r.PanWidthM} × ${r.PanHeightM}` : '—'),
              },
              {
                key: 'LatestWaterLevelCm',
                label: 'Water (cm)',
                align: 'right',
                render: (r) => (r.LatestWaterLevelCm != null ? formatNumber(r.LatestWaterLevelCm, 1) : (r.CurrentWaterLevelCm != null ? formatNumber(r.CurrentWaterLevelCm, 1) : '-')),
              },
              {
                key: 'LatestDensityBe',
                label: 'Density (°Bé)',
                align: 'right',
                render: (r) => (r.LatestDensityBe != null ? formatNumber(r.LatestDensityBe, 2) : '-'),
              },
              {
                key: 'LatestSaltMT',
                label: 'Salt (MT)',
                align: 'right',
                render: (r) => (r.LatestSaltMT != null ? formatNumber(r.LatestSaltMT, 2) : '-'),
              },
              {
                key: 'GridStatus',
                label: 'Status',
                render: (r) => {
                  const st = STATUS_META[r.GridStatus] || STATUS_META.ACTIVE;
                  return (
                    <span className="aerial-status-pill" style={{ background: st.pillBg, color: st.pillColor }}>
                      {st.label}
                    </span>
                  );
                },
              },
              {
                key: 'actions',
                label: 'Details',
                render: (r) => (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => openPanDetail(r)}>
                    Inspect Pan
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Server-side Pagination Controls (supports thousands of pans) */}
      <div className="pagination-bar mt-4" style={{ borderRadius: 10, border: '1px solid var(--color-border)' }}>
        <span>
          Showing page <strong>{pagination.page}</strong> of <strong>{pagination.totalPages}</strong> ({formatNumber(pagination.total, 0)} matching pans)
        </span>
        <div className="flex-gap">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={pagination.page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={pagination.page >= pagination.totalPages || loading}
            onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
          >
            Next
          </button>
        </div>
      </div>

      {/* Pan Detail Modal: Measurements, Daily Entries, Supervisors, Audit History */}
      <Modal
        isOpen={Boolean(selectedPanId)}
        onClose={() => { setSelectedPanId(null); setDetailData(null); }}
        title={detailData?.pan ? `${detailData.pan.AreaCode || detailData.pan.Location} · ${detailData.pan.SectionName || ''} — ${detailData.pan.PanNumber}` : 'Salt Pan Details'}
        wide
      >
        {detailLoading ? (
          <div className="state-box-sm">Loading pan measurements, daily entries, supervisors, and audit history...</div>
        ) : !detailData?.pan ? (
          <div className="state-box-sm">Unable to load pan details.</div>
        ) : (
          <div className="space-y-4">
            <div className="tab-bar">
              <button type="button" className={`tab-btn ${detailTab === 'measurements' ? 'active' : ''}`} onClick={() => setDetailTab('measurements')}>
                <Ruler size={14} style={{ display: 'inline', marginRight: 5 }} /> Measurements
              </button>
              <button type="button" className={`tab-btn ${detailTab === 'entries' ? 'active' : ''}`} onClick={() => setDetailTab('entries')}>
                <Droplets size={14} style={{ display: 'inline', marginRight: 5 }} /> Daily Entries ({detailData.dailyEntries?.length || 0})
              </button>
              <button type="button" className={`tab-btn ${detailTab === 'supervisors' ? 'active' : ''}`} onClick={() => setDetailTab('supervisors')}>
                <Users size={14} style={{ display: 'inline', marginRight: 5 }} /> Supervisors ({detailData.supervisors?.length || 0})
              </button>
              <button type="button" className={`tab-btn ${detailTab === 'audit' ? 'active' : ''}`} onClick={() => setDetailTab('audit')}>
                <History size={14} style={{ display: 'inline', marginRight: 5 }} /> Audit History ({(detailData.auditHistory?.length || 0) + (detailData.corrections?.length || 0)})
              </button>
            </div>

            {detailTab === 'measurements' && (
              <div className="grid-2">
                <div style={{ padding: 14, borderRadius: 8, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', fontSize: 13 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>Structure &amp; Target Dimensions</div>
                  <div>Area ID: <strong>{detailData.pan.Location || '—'}</strong></div>
                  <div>Section: <strong>{detailData.pan.SectionName || '—'}</strong></div>
                  <div>Pan ID: <strong>{detailData.pan.PanNumber}</strong> ({detailData.pan.PanName})</div>
                  <div>Pan Type: <strong>{detailData.pan.PanCategory === 'THEPPAM' ? 'Thippam (Theppam)' : 'Pathi (Patthy)'}</strong></div>
                  <div>Dimensions (W × H): <strong>{detailData.pan.PanWidthM ?? '—'} m × {detailData.pan.PanHeightM ?? '—'} m</strong></div>
                  {detailData.pan.PanCategory !== 'THEPPAM' && (
                    <div>Grid Lines (V / H): <strong>{detailData.pan.VerticalLines ?? '—'} / {detailData.pan.HorizontalLines ?? '—'}</strong></div>
                  )}
                  <div>Land Area: <strong>{formatNumber(detailData.pan.AreaAcres, 2)} ac ({formatNumber(detailData.pan.AreaHectares, 2)} ha)</strong></div>
                </div>

                <div style={{ padding: 14, borderRadius: 8, background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', fontSize: 13 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>Water, Harvest Cycle &amp; GPS</div>
                  <div>Target Water Level: <strong>{detailData.pan.WaterLevelMinCm ?? '—'} – {detailData.pan.WaterLevelMaxCm ?? '—'} cm</strong></div>
                  <div>Live Water Level: <strong>{detailData.pan.CurrentWaterLevelCm ?? '—'} cm</strong></div>
                  <div>Live Water Volume: <strong>{formatNumber(detailData.pan.CurrentWaterVolKL, 2)} KL</strong></div>
                  <div>Water Supply Status: <strong>{detailData.pan.WaterSupplyDone ? `Done (${formatDate(detailData.pan.WaterSuppliedDate)})` : 'Not Done'}</strong></div>
                  <div>15-Day Harvest Date: <strong>{detailData.pan.ExpectedHarvestDate ? formatDate(detailData.pan.ExpectedHarvestDate) : '—'}</strong></div>
                  <div>GPS Coordinates: <strong>{detailData.pan.Latitude != null ? `${detailData.pan.Latitude}, ${detailData.pan.Longitude} (±${detailData.pan.GpsAccuracyM ?? '-'}m)` : 'Not Registered'}</strong></div>
                  {detailData.pan.Latitude != null && detailData.pan.Longitude != null && (
                    <div style={{ marginTop: 6 }}>
                      <a href={`https://www.google.com/maps?q=${detailData.pan.Latitude},${detailData.pan.Longitude}`} target="_blank" rel="noreferrer" style={{ color: '#0284c7', textDecoration: 'underline', fontSize: 12 }}>
                        Open Pan GPS in Maps
                      </a>
                    </div>
                  )}
                </div>
              </div>
            )}

            {detailTab === 'entries' && (
              <DataTable
                keyField="PanEntryId"
                rows={detailData.dailyEntries || []}
                emptyMessage="No daily entries recorded for this pan."
                columns={[
                  { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
                  { key: 'dims', label: 'W × H', render: (r) => `${r.PanWidthM ?? '-'} × ${r.PanHeightM ?? '-'}` },
                  { key: 'WaterLevelCm', label: 'Water (cm)', align: 'right', render: (r) => r.WaterLevelCm ?? '-' },
                  { key: 'WaterInflowKL', label: 'Supplied (KL)', align: 'right', render: (r) => r.WaterInflowKL ?? '-' },
                  { key: 'CurrentDegree', label: 'Density (°Bé)', align: 'right', render: (r) => r.CurrentDegree ?? '-' },
                  { key: 'TemperatureC', label: 'Temp (°C)', align: 'right', render: (r) => r.TemperatureC ?? '-' },
                  { key: 'HarvestedSaltMT', label: 'Salt (MT)', align: 'right', render: (r) => r.HarvestedSaltMT ?? '-' },
                  { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', align: 'right', render: (r) => r.GypsumCollectedMT ?? '-' },
                  { key: 'SupervisorName', label: 'Supervisor' },
                  { key: 'ValidationStatus', label: 'Validation', render: (r) => <StatusBadge status={r.ValidationStatus || 'SUBMITTED'} /> },
                ]}
              />
            )}

            {detailTab === 'supervisors' && (
              <div className="space-y-3">
                <DataTable
                  keyField="UserId"
                  rows={detailData.supervisors || []}
                  emptyMessage="No supervisors assigned directly to this pan or section."
                  columns={[
                    { key: 'FullName', label: 'Full Name' },
                    { key: 'Username', label: 'Username' },
                    { key: 'RoleName', label: 'Role', render: (r) => <StatusBadge status={r.RoleName} /> },
                  ]}
                />
                {detailData.alerts?.length > 0 && (
                  <div className="card">
                    <div className="card-header"><span className="card-title">Active &amp; Recent Pan Alerts</span></div>
                    <DataTable
                      keyField="AlertId"
                      rows={detailData.alerts}
                      columns={[
                        { key: 'CreatedAt', label: 'Time', render: (r) => formatDateTime(r.CreatedAt) },
                        { key: 'AlertType', label: 'Type' },
                        { key: 'Severity', label: 'Severity', render: (r) => <StatusBadge status={r.Severity} /> },
                        { key: 'Message', label: 'Message' },
                        { key: 'IsAcknowledged', label: 'Ack', render: (r) => (r.IsAcknowledged ? 'Yes' : 'Pending') },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}

            {detailTab === 'audit' && (
              <div className="space-y-3">
                <DataTable
                  keyField="AuditId"
                  rows={detailData.auditHistory || []}
                  emptyMessage="No audit logs recorded for this pan."
                  columns={[
                    { key: 'CreatedAt', label: 'Timestamp', render: (r) => formatDateTime(r.CreatedAt) },
                    { key: 'Username', label: 'User' },
                    { key: 'Action', label: 'Action' },
                    { key: 'Module', label: 'Module' },
                    { key: 'ChangeReason', label: 'Reason', render: (r) => r.ChangeReason || '-' },
                  ]}
                />
                {detailData.corrections?.length > 0 && (
                  <div className="card">
                    <div className="card-header"><span className="card-title">Manager Correction History</span></div>
                    <DataTable
                      keyField="CorrectionId"
                      rows={detailData.corrections}
                      columns={[
                        { key: 'CorrectedAt', label: 'Date', render: (r) => formatDateTime(r.CorrectedAt) },
                        { key: 'FieldName', label: 'Field' },
                        { key: 'OriginalValue', label: 'Original' },
                        { key: 'CorrectedValue', label: 'Corrected' },
                        { key: 'CorrectedByName', label: 'By' },
                        { key: 'Reason', label: 'Reason' },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
