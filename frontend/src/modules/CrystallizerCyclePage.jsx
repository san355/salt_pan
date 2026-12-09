import React, { useEffect, useState } from 'react';
import api from '../api/axiosClient';

export default function CrystallizerCyclePage() {
  const [cycles, setCycles] = useState([]);
  const [pans, setPans] = useState([]);
  const [crystallizerPanId, setCrystallizerPanId] = useState('');
  const [patthyPanId, setPatthyPanId] = useState('');
  const [startingDegree, setStartingDegree] = useState(24);
  const [actualStartDate, setActualStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [msg, setMsg] = useState('');

  const loadData = () => {
    api.get('/crystallizer-cycles').then((res) => setCycles(res.data?.data || [])).catch(() => {});
    api.get('/saltpans').then((res) => {
      const list = res.data?.data || res.data || [];
      setPans(Array.isArray(list) ? list : []);
    }).catch(() => {});
  };

  useEffect(() => { loadData(); }, []);

  const handleStartCycle = async (e) => {
    e.preventDefault();
    setMsg('');
    try {
      await api.post('/crystallizer-cycles', {
        crystallizerPanId: Number(crystallizerPanId),
        patthyPanId: Number(patthyPanId),
        startingDegree: Number(startingDegree),
        actualStartDate,
      });
      setMsg('15-day Crystallizer cycle started.');
      loadData();
    } catch (err) {
      setMsg(err.response?.data?.message || 'Failed to start cycle');
    }
  };

  const handleStatusChange = async (cycleId, cycleStatus) => {
    try {
      await api.patch(`/crystallizer-cycles/${cycleId}/status`, { cycleStatus });
      loadData();
    } catch (err) {
      setMsg(err.response?.data?.message || 'Failed to update status');
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Production Management — Crystallizer Cycle Monitoring (15-Day Reminder)</h1>
        <p className="text-sm text-slate-500">Track 24° Bé brine entry into first Patthy and automatic 15-calendar-day inspection reminders.</p>
      </div>

      {msg && <div className="p-3 rounded bg-blue-50 text-blue-800 text-sm">{msg}</div>}

      <form onSubmit={handleStartCycle} className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Crystallizer Pan</label>
          <select value={crystallizerPanId} onChange={(e) => setCrystallizerPanId(e.target.value)} required className="w-full border rounded-lg px-3 py-2 text-sm">
            <option value="">-- Select Crystallizer --</option>
            {pans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{p.Location} — {p.PanNumber}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Receiving First Patthy</label>
          <select value={patthyPanId} onChange={(e) => setPatthyPanId(e.target.value)} required className="w-full border rounded-lg px-3 py-2 text-sm">
            <option value="">-- Select Patthy --</option>
            {pans.map((p) => <option key={p.SaltpanId} value={p.SaltpanId}>{p.Location} — {p.PanNumber}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Starting Degree (°Bé)</label>
          <input type="number" step="0.1" value={startingDegree} onChange={(e) => setStartingDegree(e.target.value)} required className="w-full border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Actual Start Date</label>
          <input type="date" value={actualStartDate} onChange={(e) => setActualStartDate(e.target.value)} required className="w-full border rounded-lg px-3 py-2 text-sm" />
        </div>
        <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700">
          Start 15-Day Cycle
        </button>
      </form>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="p-3">Location</th>
              <th className="p-3">Crystallizer</th>
              <th className="p-3">First Patthy</th>
              <th className="p-3">Start Date</th>
              <th className="p-3">15-Day Reminder</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {cycles.map((c) => (
              <tr key={c.CycleId} className="hover:bg-slate-50">
                <td className="p-3">{c.Location}</td>
                <td className="p-3 font-medium">{c.CrystallizerPanNumber}</td>
                <td className="p-3">{c.PatthyPanNumber}</td>
                <td className="p-3">{String(c.ActualStartDate).slice(0, 10)}</td>
                <td className="p-3 font-semibold text-amber-700">{String(c.ReminderDate).slice(0, 10)}</td>
                <td className="p-3">
                  <span className="px-2 py-1 rounded text-xs font-semibold bg-slate-100">{c.CycleStatus}</span>
                </td>
                <td className="p-3 flex gap-2">
                  {c.CycleStatus !== 'INSPECTED' && c.CycleStatus !== 'COMPLETED' && (
                    <button onClick={() => handleStatusChange(c.CycleId, 'INSPECTED')} className="px-2 py-1 bg-emerald-600 text-white rounded text-xs">Mark Inspected</button>
                  )}
                  {c.CycleStatus === 'INSPECTED' && (
                    <button onClick={() => handleStatusChange(c.CycleId, 'COMPLETED')} className="px-2 py-1 bg-blue-600 text-white rounded text-xs">Complete</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
