import React, { useEffect, useState } from 'react';
import api from '../api/axiosClient';

export default function TargetConfigurationPage() {
  const [pans, setPans] = useState([]);
  const [selectedPanId, setSelectedPanId] = useState('');
  const [panCategory, setPanCategory] = useState('PATTHY');
  const [pumpStartDegree, setPumpStartDegree] = useState(7);
  const [pumpEndDegree, setPumpEndDegree] = useState(24);
  const [patthyMinDegree, setPatthyMinDegree] = useState(24);
  const [patthyMaxDegree, setPatthyMaxDegree] = useState(26);
  const [patthyPoisonThreshold, setPatthyPoisonThreshold] = useState(26);
  const [tempMin, setTempMin] = useState('');
  const [tempMax, setTempMax] = useState('');
  const [waterLevelMinCm, setWaterLevelMinCm] = useState('');
  const [waterLevelMaxCm, setWaterLevelMaxCm] = useState('');
  const [expectedProductionMT, setExpectedProductionMT] = useState('');
  const [expectedLabourCount, setExpectedLabourCount] = useState('');
  const [unit, setUnit] = useState('m');
  const [panLength, setPanLength] = useState('');
  const [panWidth, setPanWidth] = useState('');
  const [panHeight, setPanHeight] = useState('');
  const [panDepth, setPanDepth] = useState('');
  const [verticalLineCount, setVerticalLineCount] = useState('');
  const [horizontalLineCount, setHorizontalLineCount] = useState('');
  const [expectedCompletedLines, setExpectedCompletedLines] = useState('');
  const [reason, setReason] = useState('Initial target configuration');
  const [history, setHistory] = useState([]);
  const [message, setMessage] = useState('');

  useEffect(() => {
    api.get('/saltpans').then((res) => {
      const list = res.data?.data || res.data || [];
      setPans(Array.isArray(list) ? list : []);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedPanId) return;
    api.get(`/pan-targets/${selectedPanId}`).then((res) => {
      const t = res.data?.data;
      if (!t) {
        setHistory([]);
        return;
      }
      setPanCategory(t.PanCategory || 'PATTHY');
      setPumpStartDegree(t.PumpStartDegree ?? 7);
      setPumpEndDegree(t.PumpEndDegree ?? 24);
      setPatthyMinDegree(t.PatthyMinDegree ?? 24);
      setPatthyMaxDegree(t.PatthyMaxDegree ?? 26);
      setPatthyPoisonThreshold(t.PatthyPoisonThreshold ?? 26);
      setTempMin(t.TempMin ?? '');
      setTempMax(t.TempMax ?? '');
      setWaterLevelMinCm(t.WaterLevelMinCm ?? '');
      setWaterLevelMaxCm(t.WaterLevelMaxCm ?? '');
      setExpectedProductionMT(t.ExpectedProductionMT ?? '');
      setExpectedLabourCount(t.ExpectedLabourCount ?? '');
      if (t.dimensions) {
        setUnit(t.dimensions.Unit || 'm');
        setPanLength(t.dimensions.PanLength ?? '');
        setPanWidth(t.dimensions.PanWidth ?? '');
        setPanHeight(t.dimensions.PanHeight ?? '');
        setPanDepth(t.dimensions.PanDepth ?? '');
        setVerticalLineCount(t.dimensions.VerticalLineCount ?? '');
        setHorizontalLineCount(t.dimensions.HorizontalLineCount ?? '');
        setExpectedCompletedLines(t.dimensions.ExpectedCompletedLines ?? '');
      }
      setHistory(t.versionHistory || []);
    }).catch(() => {});
  }, [selectedPanId]);

  const handleSave = async (e) => {
    e.preventDefault();
    setMessage('');
    try {
      await api.post('/pan-targets', {
        saltpanId: Number(selectedPanId),
        panCategory,
        pumpStartDegree: Number(pumpStartDegree),
        pumpEndDegree: Number(pumpEndDegree),
        patthyMinDegree: Number(patthyMinDegree),
        patthyMaxDegree: Number(patthyMaxDegree),
        patthyPoisonThreshold: Number(patthyPoisonThreshold),
        tempMin: tempMin === '' ? null : Number(tempMin),
        tempMax: tempMax === '' ? null : Number(tempMax),
        waterLevelMinCm: waterLevelMinCm === '' ? null : Number(waterLevelMinCm),
        waterLevelMaxCm: waterLevelMaxCm === '' ? null : Number(waterLevelMaxCm),
        expectedProductionMT: expectedProductionMT === '' ? null : Number(expectedProductionMT),
        expectedLabourCount: expectedLabourCount === '' ? null : Number(expectedLabourCount),
        reason,
        dimensions: {
          unit,
          panLength: Number(panLength || 0),
          panWidth: Number(panWidth || 0),
          panHeight: Number(panHeight || 0),
          panDepth: Number(panDepth || 0),
          verticalLineCount: Number(verticalLineCount || 0),
          horizontalLineCount: Number(horizontalLineCount || 0),
          expectedCompletedLines: expectedCompletedLines === '' ? null : Number(expectedCompletedLines),
        },
      });
      setMessage('Target configuration saved with version history.');
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save target');
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Production Management — Target Configuration</h1>
        <p className="text-sm text-slate-500">Configure individual pan degree targets (Pump 7–24° Bé, Patthy 24–26° Bé), dimensions, and harvesting lines.</p>
      </div>

      {message && <div className="p-3 rounded bg-blue-50 text-blue-800 text-sm">{message}</div>}

      <form onSubmit={handleSave} className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Select Individual Pan</label>
            <select value={selectedPanId} onChange={(e) => setSelectedPanId(e.target.value)} required className="w-full border rounded-lg px-3 py-2 text-sm">
              <option value="">-- Choose Pan --</option>
              {pans.map((p) => (
                <option key={p.SaltpanId} value={p.SaltpanId}>{p.Location} — {p.PanNumber} ({p.PanName})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Pan Category</label>
            <select value={panCategory} onChange={(e) => setPanCategory(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm">
              <option value="PUMP">Pump (7°–24° Bé)</option>
              <option value="PATTHY">Patthy (24°–26° Bé)</option>
              <option value="THEPPAM">Theppam</option>
              <option value="CRYSTALLIZER">Crystallizer</option>
              <option value="OTHER">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Reason for Update</label>
            <input value={reason} onChange={(e) => setReason(e.target.value)} required className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 pt-2 border-t">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Pump Start (°Bé)</label>
            <input type="number" step="0.1" value={pumpStartDegree} onChange={(e) => setPumpStartDegree(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Pump End (°Bé)</label>
            <input type="number" step="0.1" value={pumpEndDegree} onChange={(e) => setPumpEndDegree(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Patthy Min (°Bé)</label>
            <input type="number" step="0.1" value={patthyMinDegree} onChange={(e) => setPatthyMinDegree(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Patthy Max (°Bé)</label>
            <input type="number" step="0.1" value={patthyMaxDegree} onChange={(e) => setPatthyMaxDegree(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-red-600 mb-1">POISON / CRITICAL (&gt; °Bé)</label>
            <input type="number" step="0.1" value={patthyPoisonThreshold} onChange={(e) => setPatthyPoisonThreshold(e.target.value)} className="w-full border border-red-300 rounded-lg px-3 py-2 text-sm" />
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-6 gap-4 pt-2 border-t">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Unit</label>
            <select value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm">
              <option value="m">Metres (m)</option>
              <option value="cm">Centimetres (cm)</option>
              <option value="mm">Millimetres (mm)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Length</label>
            <input type="number" step="0.01" value={panLength} onChange={(e) => setPanLength(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Width</label>
            <input type="number" step="0.01" value={panWidth} onChange={(e) => setPanWidth(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Vertical Lines</label>
            <input type="number" value={verticalLineCount} onChange={(e) => setVerticalLineCount(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Horizontal Lines</label>
            <input type="number" value={horizontalLineCount} onChange={(e) => setHorizontalLineCount(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Expected Lines</label>
            <input type="number" value={expectedCompletedLines} onChange={(e) => setExpectedCompletedLines(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm" />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button type="submit" className="px-5 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700">
            Save Target Version
          </button>
        </div>
      </form>

      {history.length > 0 && (
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
          <h2 className="text-lg font-semibold mb-3">Target Version History</h2>
          <div className="space-y-2 text-sm">
            {history.map((h) => (
              <div key={h.VersionId} className="p-3 bg-slate-50 rounded border flex justify-between">
                <span><strong>v{h.VersionNumber}</strong> — {h.Reason} (Effective: {String(h.EffectiveDate).slice(0, 10)})</span>
                <span className="text-slate-500">{h.UpdatedByName || 'Manager'} · {new Date(h.UpdatedAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
