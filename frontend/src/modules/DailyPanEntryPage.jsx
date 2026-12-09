import React, { useEffect, useState } from 'react';
import api from '../api/axiosClient';

export default function DailyPanEntryPage() {
  const [pans, setPans] = useState([]);
  const [search, setSearch] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [rows, setRows] = useState({});
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    api.get('/saltpans').then((res) => {
      const list = res.data?.data || res.data || [];
      setPans(Array.isArray(list) ? list : []);
    }).catch(() => {});
  }, []);

  const locations = [...new Set(pans.map((p) => p.Location).filter(Boolean))];
  const filteredPans = pans.filter((p) =>
    (!locationFilter || p.Location === locationFilter) &&
    (!search || p.PanNumber?.toLowerCase().includes(search.toLowerCase()) || p.PanName?.toLowerCase().includes(search.toLowerCase()))
  );

  const updateRow = (saltpanId, field, value) => {
    setRows((prev) => ({
      ...prev,
      [saltpanId]: { ...(prev[saltpanId] || { panCategory: 'PATTHY' }), [field]: value },
    }));
  };

  const handleSubmitBulk = async (isDraft = false) => {
    setStatusMsg('');
    const entries = Object.entries(rows)
      .filter(([, v]) => v.currentDegree !== undefined || v.waterLevelCm !== undefined || v.completedVerticalLines !== undefined)
      .map(([saltpanId, v]) => ({
        saltpanId: Number(saltpanId),
        entryDate,
        isDraft,
        panCategory: v.panCategory || 'PATTHY',
        currentDegree: v.currentDegree !== '' && v.currentDegree !== undefined ? Number(v.currentDegree) : null,
        temperatureC: v.temperatureC !== '' && v.temperatureC !== undefined ? Number(v.temperatureC) : null,
        waterLevelCm: v.waterLevelCm !== '' && v.waterLevelCm !== undefined ? Number(v.waterLevelCm) : null,
        completedVerticalLines: v.completedVerticalLines !== '' && v.completedVerticalLines !== undefined ? Number(v.completedVerticalLines) : null,
        completedHorizontalLines: v.completedHorizontalLines !== '' && v.completedHorizontalLines !== undefined ? Number(v.completedHorizontalLines) : null,
        harvestedSaltMT: v.harvestedSaltMT !== '' && v.harvestedSaltMT !== undefined ? Number(v.harvestedSaltMT) : null,
        remarks: v.remarks || '',
      }));

    if (entries.length === 0) {
      setStatusMsg('Please enter readings for at least one pan.');
      return;
    }

    try {
      const res = await api.post('/pan-operations/entries', { entries });
      const criticalCount = (res.data?.data || []).filter((d) => d.isPoisonCritical).length;
      setStatusMsg(
        `Submitted ${entries.length} pan entry(s).` +
        (criticalCount > 0 ? ` ALERT: ${criticalCount} pan(s) triggered POISON / CRITICAL (>26° Bé)!` : '')
      );
    } catch (err) {
      setStatusMsg(err.response?.data?.message || 'Failed to submit entries');
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Production Management — Daily Pan Entry (Bulk &amp; Individual)</h1>
          <p className="text-sm text-slate-500">Enter daily degree, water level, temperature, and vertical/horizontal harvesting lines.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => handleSubmitBulk(true)} className="px-4 py-2 border border-slate-300 rounded-lg text-sm font-semibold hover:bg-slate-50">
            Save Draft
          </button>
          <button onClick={() => handleSubmitBulk(false)} className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700">
            Submit &amp; Validate
          </button>
        </div>
      </div>

      {statusMsg && <div className="p-3 rounded bg-blue-50 text-blue-900 text-sm font-medium">{statusMsg}</div>}

      <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 flex flex-wrap gap-4">
        <input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className="border rounded-lg px-3 py-2 text-sm" />
        <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
          <option value="">All Locations</option>
          {locations.map((loc) => <option key={loc} value={loc}>{loc}</option>)}
        </select>
        <input placeholder="Search Pan ID or Name..." value={search} onChange={(e) => setSearch(e.target.value)} className="border rounded-lg px-3 py-2 text-sm flex-1 min-w-[200px]" />
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="p-3">Pan ID</th>
              <th className="p-3">Location</th>
              <th className="p-3">Category</th>
              <th className="p-3">Degree (°Bé)</th>
              <th className="p-3">Temp (°C)</th>
              <th className="p-3">Water (cm)</th>
              <th className="p-3">Vert. Lines</th>
              <th className="p-3">Horiz. Lines</th>
              <th className="p-3">Salt (MT)</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filteredPans.slice(0, 50).map((p) => {
              const r = rows[p.SaltpanId] || {};
              return (
                <tr key={p.SaltpanId} className="hover:bg-slate-50">
                  <td className="p-3 font-medium">{p.PanNumber}</td>
                  <td className="p-3">{p.Location}</td>
                  <td className="p-3">
                    <select value={r.panCategory || 'PATTHY'} onChange={(e) => updateRow(p.SaltpanId, 'panCategory', e.target.value)} className="border rounded px-2 py-1 text-xs">
                      <option value="PUMP">PUMP</option>
                      <option value="PATTHY">PATTHY</option>
                      <option value="THEPPAM">THEPPAM</option>
                      <option value="CRYSTALLIZER">CRYSTALLIZER</option>
                    </select>
                  </td>
                  <td className="p-3"><input type="number" step="0.1" className="w-20 border rounded px-2 py-1" value={r.currentDegree ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'currentDegree', e.target.value)} /></td>
                  <td className="p-3"><input type="number" step="0.1" className="w-20 border rounded px-2 py-1" value={r.temperatureC ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'temperatureC', e.target.value)} /></td>
                  <td className="p-3"><input type="number" step="0.1" className="w-20 border rounded px-2 py-1" value={r.waterLevelCm ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'waterLevelCm', e.target.value)} /></td>
                  <td className="p-3"><input type="number" className="w-20 border rounded px-2 py-1" value={r.completedVerticalLines ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'completedVerticalLines', e.target.value)} /></td>
                  <td className="p-3"><input type="number" className="w-20 border rounded px-2 py-1" value={r.completedHorizontalLines ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'completedHorizontalLines', e.target.value)} /></td>
                  <td className="p-3"><input type="number" step="0.01" className="w-20 border rounded px-2 py-1" value={r.harvestedSaltMT ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'harvestedSaltMT', e.target.value)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
