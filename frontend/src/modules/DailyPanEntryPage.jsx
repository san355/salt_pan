import { useEffect, useState } from 'react';
import api from '../api/axiosClient';

export default function DailyPanEntryPage() {
  const [pans, setPans] = useState([]);
  const [search, setSearch] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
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
    (!categoryFilter || (p.PanCategory || 'PATTHY') === categoryFilter) &&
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
      .filter(([, v]) => v.currentDegree !== undefined || v.waterLevelCm !== undefined || v.panWidthM !== undefined || v.panHeightM !== undefined || v.completedVerticalLines !== undefined || v.harvestedSaltMT !== undefined)
      .map(([saltpanId, v]) => {
        const cat = v.panCategory || 'PATTHY';
        const isTheppam = cat === 'THEPPAM';
        return {
          saltpanId: Number(saltpanId),
          entryDate,
          isDraft,
          panCategory: cat,
          panWidthM: v.panWidthM !== '' && v.panWidthM !== undefined ? Number(v.panWidthM) : null,
          panHeightM: v.panHeightM !== '' && v.panHeightM !== undefined ? Number(v.panHeightM) : null,
          currentDegree: v.currentDegree !== '' && v.currentDegree !== undefined ? Number(v.currentDegree) : null,
          brineDensity: v.currentDegree !== '' && v.currentDegree !== undefined ? Number(v.currentDegree) : null,
          temperatureC: v.temperatureC !== '' && v.temperatureC !== undefined ? Number(v.temperatureC) : null,
          waterLevelCm: v.waterLevelCm !== '' && v.waterLevelCm !== undefined ? Number(v.waterLevelCm) : null,
          completedVerticalLines: isTheppam ? null : (v.completedVerticalLines !== '' && v.completedVerticalLines !== undefined ? Number(v.completedVerticalLines) : null),
          completedHorizontalLines: isTheppam ? null : (v.completedHorizontalLines !== '' && v.completedHorizontalLines !== undefined ? Number(v.completedHorizontalLines) : null),
          harvestedSaltMT: v.harvestedSaltMT !== '' && v.harvestedSaltMT !== undefined ? Number(v.harvestedSaltMT) : null,
          remarks: v.remarks || '',
          densityPhotoUrl: v.densityPhotoUrl || null,
          temperaturePhotoUrl: v.temperaturePhotoUrl || null,
          photoUrls: [v.densityPhotoUrl, v.temperaturePhotoUrl].filter(Boolean),
        };
      });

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
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
          <option value="">All Types</option>
          <option value="PATTHY">Patthy</option>
          <option value="THEPPAM">Theppam</option>
          <option value="PUMP">Pump</option>
          <option value="CRYSTALLIZER">Crystallizer</option>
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
              <th className="p-3">Width (m)</th>
              <th className="p-3">Height (m)</th>
              <th className="p-3">Vert. Lines</th>
              <th className="p-3">Horiz. Lines</th>
              <th className="p-3">Water Level (cm)</th>
              <th className="p-3">Salt (MT)</th>
              <th className="p-3">Density (°Bé) + Photo</th>
              <th className="p-3">Temp (°C) + Photo</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filteredPans.slice(0, 50).map((p) => {
              const r = rows[p.SaltpanId] || {};
              const rowCategory = r.panCategory || p.PanCategory || 'PATTHY';
              const isTheppamRow = rowCategory === 'THEPPAM';
              return (
                <tr key={p.SaltpanId} className="hover:bg-slate-50">
                  <td className="p-3 font-medium">{p.PanNumber}</td>
                  <td className="p-3">{p.Location}</td>
                  <td className="p-3">
                    <select value={rowCategory} onChange={(e) => updateRow(p.SaltpanId, 'panCategory', e.target.value)} className="border rounded px-2 py-1 text-xs">
                      <option value="PUMP">PUMP</option>
                      <option value="PATTHY">PATTHY</option>
                      <option value="THEPPAM">THEPPAM</option>
                      <option value="CRYSTALLIZER">CRYSTALLIZER</option>
                    </select>
                  </td>
                  <td className="p-3"><input type="number" step="0.01" className="w-20 border rounded px-2 py-1" placeholder={p.PanWidthM ?? ''} value={r.panWidthM ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'panWidthM', e.target.value)} /></td>
                  <td className="p-3"><input type="number" step="0.01" className="w-20 border rounded px-2 py-1" placeholder={p.PanHeightM ?? ''} value={r.panHeightM ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'panHeightM', e.target.value)} /></td>
                  <td className="p-3">
                    {isTheppamRow ? (
                      <span className="text-xs text-slate-400">N/A</span>
                    ) : (
                      <input type="number" className="w-16 border rounded px-2 py-1" value={r.completedVerticalLines ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'completedVerticalLines', e.target.value)} />
                    )}
                  </td>
                  <td className="p-3">
                    {isTheppamRow ? (
                      <span className="text-xs text-slate-400">N/A</span>
                    ) : (
                      <input type="number" className="w-16 border rounded px-2 py-1" value={r.completedHorizontalLines ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'completedHorizontalLines', e.target.value)} />
                    )}
                  </td>
                  <td className="p-3"><input type="number" step="0.1" min="0" className="w-20 border rounded px-2 py-1" placeholder={p.WaterLevelMinCm != null ? `${p.WaterLevelMinCm}-${p.WaterLevelMaxCm ?? ''}` : 'cm'} value={r.waterLevelCm ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'waterLevelCm', e.target.value)} /></td>
                  <td className="p-3"><input type="number" step="0.01" className="w-20 border rounded px-2 py-1" value={r.harvestedSaltMT ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'harvestedSaltMT', e.target.value)} /></td>
                  <td className="p-3">
                    <input type="number" step="0.1" className="w-20 border rounded px-2 py-1 mb-1 block" placeholder="°Bé" value={r.currentDegree ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'currentDegree', e.target.value)} />
                    <input
                      type="file"
                      accept="image/*"
                      className="text-xs w-32"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const fd = new FormData();
                        fd.append('photo', file);
                        try {
                          const up = await api.post('/pan-operations/upload-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
                          updateRow(p.SaltpanId, 'densityPhotoUrl', up.data?.data?.url || '');
                        } catch {
                          setStatusMsg('Density photo upload failed');
                        }
                      }}
                    />
                    {r.densityPhotoUrl && <span className="text-xs text-emerald-700 block">Density Photo OK</span>}
                  </td>
                  <td className="p-3">
                    <input type="number" step="0.1" className="w-20 border rounded px-2 py-1 mb-1 block" placeholder="°C" value={r.temperatureC ?? ''} onChange={(e) => updateRow(p.SaltpanId, 'temperatureC', e.target.value)} />
                    <input
                      type="file"
                      accept="image/*"
                      className="text-xs w-32"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const fd = new FormData();
                        fd.append('photo', file);
                        try {
                          const up = await api.post('/pan-operations/upload-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
                          updateRow(p.SaltpanId, 'temperaturePhotoUrl', up.data?.data?.url || '');
                        } catch {
                          setStatusMsg('Temperature photo upload failed');
                        }
                      }}
                    />
                    {r.temperaturePhotoUrl && <span className="text-xs text-emerald-700 block">Temp Photo OK</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
