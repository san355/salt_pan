import { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Trash2, Users } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import { formatCurrency, formatDate, todayIso } from '../utils/formatters';

const CATEGORY_LABELS = {
  MALE: 'Male',
  FEMALE: 'Female',
  WATER_MAN: 'Water Man',
};

export default function LabourPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isSupervisor = user?.role === 'SUPERVISOR';
  const canManageGangani = !isSupervisor;

  const [ganganis, setGanganis] = useState([]);
  const [categories, setCategories] = useState([]);
  const [entries, setEntries] = useState([]);
  const [weeklySummary, setWeeklySummary] = useState([]);
  const [weekFilter, setWeekFilter] = useState('ALL');
  const [plots, setPlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Add Category Modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');

  // Manager / MD: Add & Edit Gangani Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({
    ganganiName: '',
    areaName: '',
    plotIds: [],
  });

  // Supervisor: Daily Gangani Labour & Salary Entry Form
  const [entryForm, setEntryForm] = useState({
    entryDate: todayIso(),
    ganganiId: '',
    workerCategory: 'Male',
    labourCount: '',
    perSalary: '',
  });

  const totalSalary = useMemo(() => {
    const count = Number(entryForm.labourCount || 0);
    const rate = Number(entryForm.perSalary || 0);
    if (!Number.isFinite(count) || !Number.isFinite(rate) || count <= 0 || rate < 0) return 0;
    return Math.round(count * rate);
  }, [entryForm.labourCount, entryForm.perSalary]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const reqs = [
        axiosClient.get('/ganganis'),
        axiosClient.get('/ganganis/categories'),
        axiosClient.get('/ganganis/entries'),
        axiosClient.get('/ganganis/weekly-summary'),
      ];
      if (canManageGangani) {
        reqs.push(axiosClient.get('/location-plots/pan-data'));
      }
      const [gRes, cRes, eRes, wRes, pRes] = await Promise.all(reqs);
      setGanganis(gRes.data?.data || []);
      const cats = cRes.data?.data || [];
      setCategories(cats);
      if (cats.length > 0) {
        setEntryForm((prev) => ({
          ...prev,
          workerCategory: cats.some((c) => c.CategoryName === prev.workerCategory)
            ? prev.workerCategory
            : cats[0].CategoryName,
        }));
      }
      setEntries(eRes.data?.data || []);
      setWeeklySummary(wRes.data?.data || []);
      if (pRes) setPlots(pRes.data?.data || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [canManageGangani, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const areas = useMemo(() => {
    const map = new Map();
    for (const pl of plots) {
      const code = pl.LocationCode || pl.LocationName;
      if (!code) continue;
      if (!map.has(code)) {
        map.set(code, pl.LocationName || code);
      }
    }
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [plots]);

  const areaPlots = useMemo(() => {
    if (!form.areaName) return [];
    return plots.filter(
      (pl) => (pl.LocationCode || pl.LocationName) === form.areaName
    );
  }, [plots, form.areaName]);

  const openAddModal = () => {
    setEditingId(null);
    setForm({ ganganiName: '', areaName: '', plotIds: [] });
    setModalOpen(true);
  };

  const openEditModal = (row) => {
    setEditingId(row.GanganiId);
    setForm({
      ganganiName: row.GanganiName || '',
      areaName: row.AreaName || '',
      plotIds: Array.isArray(row.plotIds) ? row.plotIds.map(Number) : [],
    });
    setModalOpen(true);
  };

  const togglePlot = (plotId) => {
    setForm((prev) => {
      const exists = prev.plotIds.includes(plotId);
      return {
        ...prev,
        plotIds: exists
          ? prev.plotIds.filter((id) => id !== plotId)
          : [...prev.plotIds, plotId],
      };
    });
  };

  const handleAreaChange = (areaName) => {
    setForm((prev) => ({
      ...prev,
      areaName,
      plotIds: [],
    }));
  };

  const handleSubmitGangani = async (e) => {
    e.preventDefault();
    if (saving || !canManageGangani) return;
    if (!form.ganganiName.trim()) {
      toast.error('Please enter Gangani name');
      return;
    }
    if (!form.areaName) {
      toast.error('Please select an Area');
      return;
    }
    if (form.plotIds.length === 0) {
      toast.error('Please choose at least one plot');
      return;
    }

    const chosenPlotNames = areaPlots
      .filter((pl) => form.plotIds.includes(pl.PlotId))
      .map((pl) => pl.PlotName);

    setSaving(true);
    try {
      const payload = {
        ganganiName: form.ganganiName.trim(),
        areaName: form.areaName,
        plotIds: form.plotIds,
        plotNames: chosenPlotNames,
      };
      if (editingId) {
        await axiosClient.put(`/ganganis/${editingId}`, payload);
        toast.success('Gangani updated successfully');
      } else {
        await axiosClient.post('/ganganis', payload);
        toast.success('Gangani added successfully');
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGangani = async (row) => {
    if (!row?.GanganiId || saving || !canManageGangani) return;
    if (!window.confirm(`Delete Gangani "${row.GanganiName}"?`)) return;
    setSaving(true);
    try {
      await axiosClient.delete(`/ganganis/${row.GanganiId}`);
      toast.success('Gangani deleted');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitEntry = async (e) => {
    e.preventDefault();
    if (saving || !isSupervisor) return;
    if (!entryForm.ganganiId) {
      toast.error('Please choose a Gangani');
      return;
    }
    const count = parseInt(entryForm.labourCount, 10);
    const rate = Number(entryForm.perSalary);
    if (!Number.isInteger(count) || count <= 0) {
      toast.error('Enter valid labour count');
      return;
    }
    if (!Number.isFinite(rate) || rate < 0) {
      toast.error('Enter valid per salary');
      return;
    }

    setSaving(true);
    try {
      await axiosClient.post('/ganganis/entries', {
        entryDate: entryForm.entryDate || todayIso(),
        ganganiId: Number(entryForm.ganganiId),
        workerCategory: entryForm.workerCategory,
        labourCount: count,
        perSalary: rate,
      });
      toast.success('Gangani labour entry saved');
      setEntryForm((prev) => ({
        ...prev,
        entryDate: todayIso(),
        labourCount: '',
        perSalary: '',
      }));
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEntry = async (row) => {
    if (!row?.EntryId || saving) return;
    if (!window.confirm('Delete this Gangani labour entry?')) return;
    setSaving(true);
    try {
      await axiosClient.delete(`/ganganis/entries/${row.EntryId}`);
      toast.success('Entry deleted');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddCategory = async (e) => {
    e.preventDefault();
    if (saving) return;
    const name = newCategoryName.trim();
    if (!name) {
      toast.error('Please enter category name');
      return;
    }
    setSaving(true);
    try {
      await axiosClient.post('/ganganis/categories', { categoryName: name });
      toast.success(`Category "${name}" added`);
      setNewCategoryName('');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCategory = async (cat) => {
    if (!cat?.CategoryId || saving) return;
    if (!window.confirm(`Remove category "${cat.CategoryName}"?`)) return;
    setSaving(true);
    try {
      await axiosClient.delete(`/ganganis/categories/${cat.CategoryId}`);
      toast.success('Category deleted');
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Employees"
        subtitle={
          isSupervisor
            ? 'Record daily Gangani labour count and auto-calculated salary.'
            : 'Add and manage Gangani assignments by Area and Chosen Plots, and review daily Gangani labour entries.'
        }
        actions={
          <div className="flex-gap">
            <button type="button" className="btn btn-outline" onClick={() => setCatModalOpen(true)}>
              <Plus size={15} /> Add Category
            </button>
            {canManageGangani && (
              <button type="button" className="btn btn-primary" onClick={openAddModal}>
                <Plus size={15} /> Add Gangani
              </button>
            )}
          </div>
        }
      />

      {/* Supervisor: Daily Gangani Labour & Salary Entry Form (No Add Gangani here) */}
      {isSupervisor && (
        <div className="card">
          <div className="card-header">
            <span className="card-title"><Users size={15} /> Daily Gangani Labour &amp; Salary Entry</span>
          </div>
          <form onSubmit={handleSubmitEntry} className="card-body">
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">Daily Date *</label>
                <input
                  type="date"
                  required
                  className="form-control"
                  value={entryForm.entryDate}
                  onChange={(e) => setEntryForm((prev) => ({ ...prev, entryDate: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Choose Gangani *</label>
                <select
                  required
                  className="form-control"
                  value={entryForm.ganganiId}
                  onChange={(e) => setEntryForm((prev) => ({ ...prev, ganganiId: e.target.value }))}
                >
                  <option value="">-- Select Gangani --</option>
                  {ganganis.map((g) => (
                    <option key={g.GanganiId} value={g.GanganiId}>
                      {g.GanganiName} ({g.AreaName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Category *</label>
                <select
                  required
                  className="form-control"
                  value={entryForm.workerCategory}
                  onChange={(e) => setEntryForm((prev) => ({ ...prev, workerCategory: e.target.value }))}
                >
                  {categories.length === 0 ? (
                    <>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Water Man">Water Man</option>
                    </>
                  ) : (
                    categories.map((c) => (
                      <option key={c.CategoryId} value={c.CategoryName}>
                        {c.CategoryName}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Labour Count *</label>
                <input
                  type="number"
                  min="1"
                  required
                  className="form-control"
                  placeholder="Enter labour count"
                  value={entryForm.labourCount}
                  onChange={(e) => setEntryForm((prev) => ({ ...prev, labourCount: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Per Salary (₹) *</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  className="form-control"
                  placeholder="Enter per person salary"
                  value={entryForm.perSalary}
                  onChange={(e) => setEntryForm((prev) => ({ ...prev, perSalary: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Total Salary (Auto Calculated)</label>
                <input
                  type="text"
                  readOnly
                  className="form-control"
                  style={{ background: '#f8fafc', fontWeight: 700, color: '#0f766e' }}
                  value={formatCurrency(totalSalary)}
                />
              </div>
            </div>

            <div className="flex-gap" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button type="submit" className="btn btn-teal" disabled={saving || ganganis.length === 0}>
                {saving ? 'Saving...' : 'Save Daily Entry'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manager / MD / Admin: Gangani Master List */}
      {canManageGangani && (
        <div className="card">
          <div className="card-header">
            <span className="card-title"><Users size={15} /> Gangani List ({ganganis.length})</span>
          </div>
          <DataTable
            keyField="GanganiId"
            loading={loading}
            rows={ganganis}
            emptyMessage="No Gangani records added yet. Click 'Add Gangani' to create one."
            columns={[
              {
                key: 'GanganiName',
                label: 'Gangani Name',
                render: (r) => <strong>{r.GanganiName}</strong>,
              },
              { key: 'AreaName', label: 'Area' },
              {
                key: 'plotNames',
                label: 'Chosen Plots',
                render: (r) => {
                  const names = Array.isArray(r.plotNames) && r.plotNames.length > 0
                    ? r.plotNames
                    : (r.plotIds || []).map((id) => `Plot #${id}`);
                  return (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {names.map((name, idx) => (
                        <span
                          key={`${r.GanganiId}-pl-${idx}`}
                          style={{
                            fontSize: 11.5,
                            fontWeight: 600,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: '#eff6ff',
                            color: '#1e40af',
                            border: '1px solid #bfdbfe',
                          }}
                        >
                          {name}
                        </span>
                      ))}
                    </div>
                  );
                },
              },
              {
                key: 'CreatedAt',
                label: 'Created',
                render: (r) => formatDate(r.CreatedAt),
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <div className="flex-gap">
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => openEditModal(r)}>
                      <Edit3 size={13} /> Edit
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteGangani(r)}>
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Weekly Salary Summary — Count-wise & Total Salary (Visible to Manager, PA, MD, Supervisor) */}
      {(() => {
        const weekOptions = [];
        const seenWeeks = new Set();
        for (const r of weeklySummary) {
          const ws = String(r.WeekStart || '').slice(0, 10);
          const we = String(r.WeekEnd || '').slice(0, 10);
          if (ws && !seenWeeks.has(ws)) {
            seenWeeks.add(ws);
            weekOptions.push({ ws, we });
          }
        }
        const filteredWeekly = (weekFilter === 'ALL'
          ? weeklySummary
          : weeklySummary.filter((r) => String(r.WeekStart || '').slice(0, 10) === weekFilter)
        ).map((r, idx) => ({ ...r, _rowKey: `${r.WeekStart}-${r.GanganiId}-${r.WorkerCategory}-${idx}` }));

        const totalCount = filteredWeekly.reduce((s, r) => s + Number(r.TotalLabourCount || 0), 0);
        const totalWeeklySalary = filteredWeekly.reduce((s, r) => s + Number(r.TotalSalary || 0), 0);
        const catTotals = new Map();
        for (const r of filteredWeekly) {
          const cat = CATEGORY_LABELS[r.WorkerCategory] || r.WorkerCategory;
          const prev = catTotals.get(cat) || { count: 0, salary: 0 };
          catTotals.set(cat, {
            count: prev.count + Number(r.TotalLabourCount || 0),
            salary: prev.salary + Number(r.TotalSalary || 0),
          });
        }

        return (
          <div className="card">
            <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
              <span className="card-title"><Users size={15} /> Weekly Salary Summary (Count-wise &amp; Total Salary)</span>
              <select
                className="form-control"
                style={{ width: 240 }}
                value={weekFilter}
                onChange={(e) => setWeekFilter(e.target.value)}
              >
                <option value="ALL">All Weeks</option>
                {weekOptions.map((w) => (
                  <option key={w.ws} value={w.ws}>
                    {formatDate(w.ws)} – {formatDate(w.we)}
                  </option>
                ))}
              </select>
            </div>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                padding: '10px 14px',
                borderBottom: '1px solid #e2e8f0',
                background: '#f8fafc',
                alignItems: 'center',
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                Total Count: <span style={{ color: '#1d4ed8' }}>{totalCount}</span>
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                Total Weekly Salary: <span style={{ color: '#0f766e' }}>{formatCurrency(totalWeeklySalary)}</span>
              </div>
              {Array.from(catTotals.entries()).map(([cat, val]) => (
                <span
                  key={cat}
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '3px 10px',
                    borderRadius: 999,
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    color: '#334155',
                  }}
                >
                  {cat}: {val.count} ({formatCurrency(val.salary)})
                </span>
              ))}
            </div>
            <DataTable
              keyField="_rowKey"
              loading={loading}
              rows={filteredWeekly}
              emptyMessage="No weekly Gangani salary records yet."
              columns={[
                {
                  key: 'WeekStart',
                  label: 'Week',
                  render: (r) => `${formatDate(r.WeekStart)} – ${formatDate(r.WeekEnd)}`,
                },
                { key: 'GanganiName', label: 'Gangani Name', render: (r) => <strong>{r.GanganiName}</strong> },
                { key: 'AreaName', label: 'Area', render: (r) => r.AreaName || '-' },
                {
                  key: 'WorkerCategory',
                  label: 'Category',
                  render: (r) => CATEGORY_LABELS[r.WorkerCategory] || r.WorkerCategory,
                },
                {
                  key: 'TotalLabourCount',
                  label: 'Total Count',
                  align: 'right',
                  render: (r) => <strong>{r.TotalLabourCount}</strong>,
                },
                {
                  key: 'TotalSalary',
                  label: 'Total Salary',
                  align: 'right',
                  render: (r) => <strong style={{ color: '#0f766e' }}>{formatCurrency(r.TotalSalary)}</strong>,
                },
              ]}
            />
          </div>
        );
      })()}

      {/* Daily Gangani Labour & Salary Entries Table (Supervisor only) */}
      {isSupervisor && (
        <div className="card">
          <div className="card-header">
            <span className="card-title"><Users size={15} /> Daily Gangani Labour &amp; Salary Entries ({entries.length})</span>
          </div>
          <DataTable
            keyField="EntryId"
            loading={loading}
            rows={entries}
            emptyMessage="No daily Gangani labour entries recorded yet."
            columns={[
              { key: 'EntryDate', label: 'Date', render: (r) => formatDate(r.EntryDate) },
              { key: 'GanganiName', label: 'Gangani Name', render: (r) => <strong>{r.GanganiName}</strong> },
              { key: 'AreaName', label: 'Area', render: (r) => r.AreaName || '-' },
              {
                key: 'WorkerCategory',
                label: 'Category',
                render: (r) => CATEGORY_LABELS[r.WorkerCategory] || r.WorkerCategory,
              },
              { key: 'LabourCount', label: 'Labour Count', align: 'right' },
              { key: 'PerSalary', label: 'Per Salary', align: 'right', render: (r) => formatCurrency(r.PerSalary) },
              {
                key: 'TotalSalary',
                label: 'Total Salary',
                align: 'right',
                render: (r) => <strong>{formatCurrency(r.TotalSalary)}</strong>,
              },
              { key: 'EnteredByName', label: 'Supervisor', render: (r) => r.EnteredByName || '-' },
              {
                key: 'actions',
                label: 'Action',
                render: (r) => (
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteEntry(r)}>
                    <Trash2 size={13} /> Delete
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Add / Edit Gangani Modal (Manager / MD / Admin only) */}
      {canManageGangani && (
        <Modal
          isOpen={modalOpen}
          onClose={() => { if (!saving) setModalOpen(false); }}
          title={editingId ? 'Edit Gangani' : 'Add Gangani'}
        >
          <form onSubmit={handleSubmitGangani} className="space-y-4">
            <div className="form-group">
              <label className="form-label">Gangani Name *</label>
              <input
                type="text"
                required
                className="form-control"
                placeholder="Enter Gangani name"
                value={form.ganganiName}
                onChange={(e) => setForm((prev) => ({ ...prev, ganganiName: e.target.value }))}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Area *</label>
              <select
                required
                className="form-control"
                value={form.areaName}
                onChange={(e) => handleAreaChange(e.target.value)}
              >
                <option value="">-- Select Area --</option>
                {areas.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name && a.name !== a.code ? `${a.code} — ${a.name}` : a.code}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label className="form-label" style={{ marginBottom: 0 }}>
                  Chosen Plots * {form.plotIds.length > 0 ? `(${form.plotIds.length} selected)` : ''}
                </label>
                {areaPlots.length > 0 && (
                  <div className="flex-gap">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setForm((prev) => ({ ...prev, plotIds: areaPlots.map((p) => p.PlotId) }))}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setForm((prev) => ({ ...prev, plotIds: [] }))}
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
              {!form.areaName ? (
                <div style={{ padding: 10, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12.5, color: '#64748b' }}>
                  Select an Area first to view and choose plots.
                </div>
              ) : areaPlots.length === 0 ? (
                <div style={{ padding: 10, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12.5, color: '#64748b' }}>
                  No plots found for this area.
                </div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
                    gap: 8,
                    maxHeight: 240,
                    overflowY: 'auto',
                    padding: 10,
                    borderRadius: 8,
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                  }}
                >
                  {areaPlots.map((pl) => {
                    const checked = form.plotIds.includes(pl.PlotId);
                    return (
                      <label
                        key={pl.PlotId}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 10px',
                          borderRadius: 6,
                          cursor: 'pointer',
                          background: checked ? '#eff6ff' : '#ffffff',
                          border: `1px solid ${checked ? '#3b82f6' : '#e2e8f0'}`,
                          fontSize: 12.5,
                          fontWeight: checked ? 700 : 500,
                          color: checked ? '#1e40af' : '#334155',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePlot(pl.PlotId)}
                        />
                        <span>{pl.PlotName}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : editingId ? 'Update Gangani' : 'Save Gangani'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Add Category Modal */}
      <Modal
        isOpen={catModalOpen}
        onClose={() => { if (!saving) setCatModalOpen(false); }}
        title="Manage Labour Categories"
      >
        <div className="space-y-4">
          <form onSubmit={handleAddCategory} className="flex-gap" style={{ alignItems: 'flex-end' }}>
            <div className="form-group" style={{ flex: 1, marginBottom: 0 }}>
              <label className="form-label">New Category Name *</label>
              <input
                type="text"
                required
                className="form-control"
                placeholder="e.g. Male, Female, Water Man, Helper"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Plus size={14} /> {saving ? 'Adding...' : 'Add'}
            </button>
          </form>

          <div>
            <div className="form-label" style={{ marginBottom: 6 }}>Existing Categories ({categories.length})</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {categories.map((c) => (
                <div
                  key={c.CategoryId}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: '#f1f5f9',
                    border: '1px solid #cbd5e1',
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  <span>{c.CategoryName}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteCategory(c)}
                    disabled={saving}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      border: 'none',
                      background: '#fee2e2',
                      color: '#b91c1c',
                      borderRadius: 999,
                      padding: 4,
                      cursor: 'pointer',
                    }}
                    title="Delete category"
                    aria-label="Delete category"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
