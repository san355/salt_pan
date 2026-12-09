import React, { useEffect, useState } from 'react';
import api from '../api/axiosClient';

export default function DailyValidationApprovalPage() {
  const [entries, setEntries] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [msg, setMsg] = useState('');

  const loadData = () => {
    api.get('/pan-operations/entries').then((res) => setEntries(res.data?.data || [])).catch(() => {});
    api.get('/pan-operations/alerts?acknowledged=false').then((res) => setAlerts(res.data?.data || [])).catch(() => {});
  };

  useEffect(() => { loadData(); }, []);

  const handleReview = async (id, action) => {
    setMsg('');
    try {
      await api.post(`/pan-operations/entries/${id}/review`, { action, managerRemarks: `Manager ${action.toLowerCase()}` });
      setMsg(`Entry #${id} ${action.toLowerCase()}.`);
      loadData();
    } catch (err) {
      setMsg(err.response?.data?.message || 'Review failed');
    }
  };

  const handleAck = async (alertId) => {
    try {
      await api.post(`/pan-operations/alerts/${alertId}/acknowledge`, { correctiveAction: 'Reviewed by Manager' });
      loadData();
    } catch (_) {}
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Production Management — Daily Validation &amp; Approval</h1>
        <p className="text-sm text-slate-500">Review supervisor pan entries, abnormal degree alerts (including POISON / CRITICAL &gt;26° Bé), and approve or request corrections.</p>
      </div>

      {msg && <div className="p-3 rounded bg-blue-50 text-blue-800 text-sm">{msg}</div>}

      {alerts.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-2">
          <h2 className="text-sm font-bold text-red-800">Active Abnormal &amp; Critical Alerts ({alerts.length})</h2>
          {alerts.map((a) => (
            <div key={a.AlertId} className="flex items-center justify-between bg-white p-3 rounded border border-red-100 text-sm">
              <div>
                <span className="font-bold text-red-700">[{a.Severity}]</span> {a.Location} / {a.PanNumber} — {a.Message}
              </div>
              <button onClick={() => handleAck(a.AlertId)} className="px-3 py-1 bg-red-600 text-white rounded text-xs font-semibold">Acknowledge</button>
            </div>
          ))}
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="p-3">Date</th>
              <th className="p-3">Pan</th>
              <th className="p-3">Category</th>
              <th className="p-3">Degree (°Bé)</th>
              <th className="p-3">Validation</th>
              <th className="p-3">Approval</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {entries.map((e) => (
              <tr key={e.PanEntryId} className="hover:bg-slate-50">
                <td className="p-3">{String(e.EntryDate).slice(0, 10)}</td>
                <td className="p-3 font-medium">{e.Location} — {e.PanNumber}</td>
                <td className="p-3">{e.PanCategory}</td>
                <td className="p-3">{e.CurrentDegree ?? '-'}</td>
                <td className="p-3">
                  <span className={`px-2 py-1 rounded text-xs font-semibold ${e.IsPoisonCritical ? 'bg-red-100 text-red-800' : 'bg-slate-100'}`}>
                    {e.ValidationStatus}
                  </span>
                </td>
                <td className="p-3">{e.ApprovalStatus}</td>
                <td className="p-3 flex gap-2">
                  {e.ApprovalStatus === 'PENDING' && (
                    <>
                      <button onClick={() => handleReview(e.PanEntryId, 'APPROVED')} className="px-2 py-1 bg-emerald-600 text-white rounded text-xs">Approve</button>
                      <button onClick={() => handleReview(e.PanEntryId, 'REJECTED')} className="px-2 py-1 bg-red-600 text-white rounded text-xs">Reject</button>
                    </>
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
