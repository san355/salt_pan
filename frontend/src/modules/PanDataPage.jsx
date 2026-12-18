import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Edit3, Grid, Layers, MapPin, Plus, Ruler, Trash2 } from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';

export default function PanDataPage() {
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER' || user?.role === 'ADMIN';
  const isMd = user?.role === 'MD';
  const canRegisterGps = isManager;
  const isSupervisor = user?.role === 'SUPERVISOR';
  const { toast } = useToast();
  const toastRef = useRef(toast);
  useEffect(() => { toastRef.current = toast; }, [toast]);

  const [plots, setPlots] = useState([]);
  const [plotPansMap, setPlotPansMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Manager: Add New Area -> Plot Count -> Plot Patthy/Theppam rows
  const [showAreaBox, setShowAreaBox] = useState(false);
  const [newAreaName, setNewAreaName] = useState('');
  const [activeAreaForSetup, setActiveAreaForSetup] = useState('');
  const [plotCount, setPlotCount] = useState(1);
  const [plotRows, setPlotRows] = useState([{ plotName: '', patthyCount: '', theppamCount: '' }]);

  // Visual Grid filter & selected tile popup (all roles)
  const [selectedAreaView, setSelectedAreaView] = useState('');
  const [selectedPlotId, setSelectedPlotId] = useState(null);
  const [selectedPan, setSelectedPan] = useState(null);
  const [panRecords, setPanRecords] = useState([]);
  const [pipeInspections, setPipeInspections] = useState([]);
  const [recordsLoading, setRecordsLoading] = useState(false);

  // Manager dimension, lines & GPS one-time setup with Edit toggle + Pan Name alter
  const [editingGps, setEditingGps] = useState(false);
  const [editingDim, setEditingDim] = useState(false);
  const [alterPanName, setAlterPanName] = useState('');
  const [dimForm, setDimForm] = useState({
    panWidthM: '',
    panHeightM: '',
    verticalLines: '',
    horizontalLines: '',
    waterLevelMinCm: '',
    waterLevelMaxCm: '',
    applyToPlot: false,
  });
  const [gpsState, setGpsState] = useState({ latitude: '', longitude: '', accuracyM: '', status: 'Not registered', capturing: false });

  // Supervisor entry form inside tile popup + Camera + Photo GPS Viewer
  const [entryMode, setEntryMode] = useState('DAILY');
  const [editingEntryId, setEditingEntryId] = useState(null);
  const [editingIntervalEntryId, setEditingIntervalEntryId] = useState(null);
  const [cameraField, setCameraField] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [photoViewer, setPhotoViewer] = useState(null);
  const [supForm, setSupForm] = useState({
    entryDate: new Date().toISOString().slice(0, 10),
    completedVerticalLines: '',
    completedHorizontalLines: '',
    waterLevelCm: '',
    harvestedSaltMT: '',
    gypsumMT: '',
    currentDegree: '',
    densityPhotoUrl: '',
    temperaturePhotoUrl: '',
    densityPhotoLat: null,
    densityPhotoLng: null,
    temperaturePhotoLat: null,
    temperaturePhotoLng: null,
    waterSupplyDone: false,
    waterSuppliedDate: '',
    remarks: '',
  });
  const [intervalForm, setIntervalForm] = useState({
    entryDate: new Date().toISOString().slice(0, 10),
    panHeightM: '',
    panWidthM: '',
    temperatureC: '',
  });
  const [pipeForm, setPipeForm] = useState({
    inspectionDate: new Date().toISOString().slice(0, 10),
    photoUrl: '',
    remarks: '',
    clientMetrics: null,
  });
  const [pipeAiResult, setPipeAiResult] = useState(null);
  const [uploadingPipe, setUploadingPipe] = useState(false);
  const [cleanedProofTarget, setCleanedProofTarget] = useState(null);
  const [uploadingCleanedProof, setUploadingCleanedProof] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);

  const loadData = () => {
    setLoading(true);
    setRefreshTick((t) => t + 1);
  };

  useEffect(() => {
    let active = true;
    axiosClient
      .get('/location-plots/pan-data?includePans=1')
      .then((res) => {
        if (!active) return;
        const list = res.data.data || [];
        setPlots(list);
        const map = {};
        for (const pl of list) {
          map[pl.PlotId] = pl.pans || [];
        }
        setPlotPansMap(map);
        setSelectedAreaView((prev) => {
          if (prev && list.some((p) => p.LocationCode === prev)) return prev;
          const firstArea = list.find((p) => p.LocationCode)?.LocationCode;
          return firstArea || '';
        });
        setSelectedPlotId((prev) => {
          if (prev && list.some((p) => Number(p.PlotId) === Number(prev))) return prev;
          const firstArea = list.find((p) => p.LocationCode)?.LocationCode;
          const firstPlot = list.find((p) => p.LocationCode === firstArea) || list[0];
          return firstPlot ? firstPlot.PlotId : null;
        });
      })
      .catch((err) => {
        if (active) toastRef.current.error(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refreshTick]);

  const handlePlotCountChange = (val) => {
    const n = Math.max(1, Math.min(30, Number(val) || 1));
    setPlotCount(n);
    setPlotRows((prev) => {
      const next = [...prev];
      while (next.length < n) next.push({ plotName: '', patthyCount: '', theppamCount: '' });
      return next.slice(0, n);
    });
  };

  const handleStartAreaSetup = (e) => {
    e.preventDefault();
    const clean = newAreaName.trim();
    if (!clean) return;
    setActiveAreaForSetup(clean);
    setShowAreaBox(false);
    setNewAreaName('');
    setPlotCount(1);
    setPlotRows([{ plotName: '', patthyCount: '', theppamCount: '' }]);
  };

  const handleConfirmPlots = async (e) => {
    e.preventDefault();
    if (!activeAreaForSetup) return;
    setSaving(true);
    try {
      for (const row of plotRows) {
        if (!row.plotName.trim()) continue;
        await axiosClient.post('/location-plots/pan-data', {
          locationCode: activeAreaForSetup,
          plotName: row.plotName.trim(),
          patthyCount: Number(row.patthyCount || 0),
          theppamCount: row.theppamCount === '' ? 0 : Number(row.theppamCount),
          areaType: Number(row.theppamCount || 0) > 0 ? 'PATTHY_AND_THEPPAM' : 'PATTHY_ONLY',
          generateIndividualPans: true,
        });
      }
      toastRef.current.success(`Area "${activeAreaForSetup}" & visual pan grid created!`);
      setSelectedAreaView(activeAreaForSetup);
      setActiveAreaForSetup('');
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const openPanPopup = async (pan, initialMode = 'DAILY') => {
    setSelectedPan(pan);
    setEntryMode(initialMode);
    setEditingEntryId(null);
    setEditingIntervalEntryId(null);
    setEditingGps(pan.Latitude == null || pan.Longitude == null);
    setEditingDim(!(pan.PanWidthM && pan.PanHeightM));
    setAlterPanName(pan.PanName || '');
    setDimForm({
      panWidthM: pan.PanWidthM ?? '',
      panHeightM: pan.PanHeightM ?? '',
      verticalLines: pan.VerticalLines ?? '',
      horizontalLines: pan.HorizontalLines ?? '',
      waterLevelMinCm: pan.WaterLevelMinCm ?? '',
      waterLevelMaxCm: pan.WaterLevelMaxCm ?? '',
      applyToPlot: false,
    });
    setGpsState({
      latitude: pan.Latitude != null ? String(pan.Latitude) : '',
      longitude: pan.Longitude != null ? String(pan.Longitude) : '',
      accuracyM: pan.GpsAccuracyM != null ? String(pan.GpsAccuracyM) : '',
      status: pan.Latitude != null ? 'Registered' : 'Not registered',
      capturing: false,
    });
    setSupForm({
      entryDate: new Date().toISOString().slice(0, 10),
      completedVerticalLines: pan.SupVertLines ?? '',
      completedHorizontalLines: pan.SupHorizLines ?? '',
      waterLevelCm: pan.LatestWaterLevelCm ?? pan.LatestWaterDepth ?? '',
      harvestedSaltMT: pan.LatestSaltMT ?? '',
      gypsumMT: pan.LatestGypsumMT ?? '',
      currentDegree: pan.LatestDensity ?? '',
      densityPhotoUrl: pan.DensityPhotoUrl || '',
      temperaturePhotoUrl: pan.TemperaturePhotoUrl || '',
      densityPhotoLat: pan.DensityPhotoLat ?? null,
      densityPhotoLng: pan.DensityPhotoLng ?? null,
      temperaturePhotoLat: pan.TemperaturePhotoLat ?? null,
      temperaturePhotoLng: pan.TemperaturePhotoLng ?? null,
      waterSupplyDone: Boolean(pan.WaterSupplyDone),
      waterSuppliedDate: pan.WaterSuppliedDate ? String(pan.WaterSuppliedDate).slice(0, 10) : '',
      remarks: pan.LatestRemarks || '',
    });
    setIntervalForm({
      entryDate: new Date().toISOString().slice(0, 10),
      panHeightM: pan.SupHeightM ?? '',
      panWidthM: pan.SupWidthM ?? '',
      temperatureC: pan.LatestTemp ?? '',
    });
    setPipeForm({
      inspectionDate: new Date().toISOString().slice(0, 10),
      photoUrl: '',
      remarks: '',
      clientMetrics: null,
    });
    setPipeAiResult(null);
    setCleanedProofTarget(null);
    setRecordsLoading(true);
    try {
      const r = await axiosClient.get(`/location-plots/pan-records/${pan.SaltpanId}`);
      setPanRecords(r.data?.data?.records || []);
      setPipeInspections(r.data?.data?.pipeInspections || []);
    } catch {
      setPanRecords([]);
      setPipeInspections([]);
    } finally {
      setRecordsLoading(false);
    }
  };

  const handleSaveDimensions = async (e) => {
    e.preventDefault();
    if (!selectedPan || !isManager) return;
    const isTheppam = selectedPan.PanCategory === 'THEPPAM';
    setSaving(true);
    try {
      await axiosClient.put(`/location-plots/pan-dimensions/${selectedPan.SaltpanId}`, {
        panWidthM: Number(dimForm.panWidthM),
        panHeightM: Number(dimForm.panHeightM),
        verticalLines: isTheppam || dimForm.verticalLines === '' ? null : Number(dimForm.verticalLines),
        horizontalLines: isTheppam || dimForm.horizontalLines === '' ? null : Number(dimForm.horizontalLines),
        waterLevelMinCm: null,
        waterLevelMaxCm: null,
        applyToPlot: dimForm.applyToPlot,
      });
      toastRef.current.success('Manager targets saved');
      setSelectedPan(null);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSupervisorEntry = async (e) => {
    e.preventDefault();
    if (!selectedPan || !isSupervisor || saving) return;
    const isTheppam = selectedPan.PanCategory === 'THEPPAM';
    setSaving(true);
    try {
      const res = await axiosClient.post('/pan-operations/entries', {
        entries: [{
          panEntryId: editingEntryId || undefined,
          entryType: 'DAILY',
          saltpanId: selectedPan.SaltpanId,
          entryDate: supForm.entryDate,
          panCategory: selectedPan.PanCategory || 'PATTHY',
          completedVerticalLines: isTheppam || supForm.completedVerticalLines === '' ? null : Number(supForm.completedVerticalLines),
          completedHorizontalLines: isTheppam || supForm.completedHorizontalLines === '' ? null : Number(supForm.completedHorizontalLines),
          waterLevelCm: supForm.waterLevelCm === '' ? null : Number(supForm.waterLevelCm),
          waterDepth: supForm.waterLevelCm === '' ? null : Number(supForm.waterLevelCm),
          harvestedSaltMT: supForm.harvestedSaltMT === '' ? null : Number(supForm.harvestedSaltMT),
          gypsumMT: supForm.gypsumMT === '' ? null : Number(supForm.gypsumMT),
          currentDegree: supForm.currentDegree === '' ? null : Number(supForm.currentDegree),
          brineDensity: supForm.currentDegree === '' ? null : Number(supForm.currentDegree),
          densityPhotoUrl: supForm.densityPhotoUrl || null,
          temperaturePhotoUrl: supForm.temperaturePhotoUrl || null,
          densityPhotoLat: supForm.densityPhotoLat ?? null,
          densityPhotoLng: supForm.densityPhotoLng ?? null,
          temperaturePhotoLat: supForm.temperaturePhotoLat ?? null,
          temperaturePhotoLng: supForm.temperaturePhotoLng ?? null,
          photoUrls: [supForm.densityPhotoUrl, supForm.temperaturePhotoUrl].filter(Boolean),
          waterSupplyDone: Boolean(supForm.waterSupplyDone),
          waterSuppliedDate: supForm.waterSupplyDone && supForm.waterSuppliedDate ? supForm.waterSuppliedDate : null,
          remarks: supForm.remarks || null,
        }],
      });
      const vStatus = res.data?.data?.[0]?.validationStatus;
      if (!isSupervisor && vStatus && vStatus !== 'NORMAL' && vStatus !== 'WITHIN RANGE') {
        toastRef.current.error(`Daily entry saved with status "${vStatus}"`);
      } else {
        toastRef.current.success('Daily pan entry saved!');
      }
      setSelectedPan(null);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIntervalEntry = async (e) => {
    e.preventDefault();
    if (!selectedPan || !isSupervisor || saving) return;
    setSaving(true);
    try {
      await axiosClient.post('/pan-operations/entries', {
        entries: [{
          panEntryId: editingIntervalEntryId || undefined,
          entryType: 'INTERVAL',
          saltpanId: selectedPan.SaltpanId,
          entryDate: intervalForm.entryDate,
          panCategory: selectedPan.PanCategory || 'PATTHY',
          panHeightM: intervalForm.panHeightM === '' ? null : Number(intervalForm.panHeightM),
          panWidthM: intervalForm.panWidthM === '' ? null : Number(intervalForm.panWidthM),
          temperatureC: intervalForm.temperatureC === '' ? null : Number(intervalForm.temperatureC),
        }],
      });
      toastRef.current.success('7-day Interval entry saved! Next reminder set for 7 days.');
      setSelectedPan(null);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const computeCanvasDirtMetrics = (fileOrBlob) => new Promise((resolve) => {
    try {
      const img = new Image();
      const objUrl = URL.createObjectURL(fileOrBlob);
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const size = 96;
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, size, size);
          const { data } = ctx.getImageData(0, 0, size, size);
          let dirt = 0;
          const total = size * size;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            const isDark = lum < 0.27;
            const isMud = r > g && g >= b - 5 && (r - b) >= 20 && lum >= 0.12 && lum < 0.68;
            const isAlgae = g > r + 10 && g > b + 10 && lum < 0.55;
            if (isDark || isMud || isAlgae) dirt += 1;
          }
          URL.revokeObjectURL(objUrl);
          resolve({ dirtPercentage: Number(((dirt / total) * 100).toFixed(2)) });
        } catch {
          URL.revokeObjectURL(objUrl);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    } catch {
      resolve(null);
    }
  });

  const handleSavePipeInspection = async (e) => {
    e.preventDefault();
    if (!selectedPan || !isSupervisor || saving) return;
    if (!pipeForm.photoUrl) {
      toastRef.current.error('Please upload or capture a pipe photo first');
      return;
    }
    setSaving(true);
    try {
      const res = await axiosClient.post('/pan-operations/pipe-inspections', {
        saltpanId: selectedPan.SaltpanId,
        inspectionDate: pipeForm.inspectionDate,
        photoUrl: pipeForm.photoUrl,
        remarks: pipeForm.remarks || null,
        clientMetrics: pipeForm.clientMetrics,
      });
      const saved = res.data?.data;
      setPipeAiResult(saved);
      if (saved?.AiStatus === 'DIRTY') {
        toastRef.current.error(res.data?.message || 'AI detected pipe is DIRTY! Please clean it.');
      } else {
        toastRef.current.success(res.data?.message || 'AI verified pipe is CLEAN!');
      }
      const r = await axiosClient.get(`/location-plots/pan-records/${selectedPan.SaltpanId}`);
      setPipeInspections(r.data?.data?.pipeInspections || []);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleMarkPipeCleaned = async (e) => {
    e?.preventDefault?.();
    if (!cleanedProofTarget || saving) return;
    if (!cleanedProofTarget.photoUrl) {
      toastRef.current.error('Please upload or capture a photo of the cleaned pipe as proof first');
      return;
    }
    setSaving(true);
    try {
      const res = await axiosClient.patch(`/pan-operations/pipe-inspections/${cleanedProofTarget.inspectionId}/cleaned`, {
        proofPhotoUrl: cleanedProofTarget.photoUrl,
        remarks: cleanedProofTarget.remarks || null,
        clientMetrics: cleanedProofTarget.clientMetrics,
      });
      const proofStatus = res.data?.data?.proofInspection?.AiStatus;
      if (proofStatus === 'DIRTY') {
        toastRef.current.error(res.data?.message || 'Cleaned proof uploaded, but AI still detected dirt.');
      } else {
        toastRef.current.success(res.data?.message || 'Pipe marked cleaned with proof photo and verified!');
      }
      setCleanedProofTarget(null);
      const r = await axiosClient.get(`/location-plots/pan-records/${selectedPan.SaltpanId}`);
      setPipeInspections(r.data?.data?.pipeInspections || []);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const uploadPipeFileWithMetrics = async (file) => {
    const fd = new FormData();
    fd.append('photo', file);
    const [up, clientMetrics] = await Promise.all([
      axiosClient.post('/pan-operations/upload-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } }),
      computeCanvasDirtMetrics(file),
    ]);
    return { photoUrl: up.data?.data?.url || '', clientMetrics };
  };

  const handlePhotoUpload = async (file, field) => {
    if (!file) return;
    if (field === 'pipePhotoUrl') {
      setUploadingPipe(true);
      try {
        const { photoUrl, clientMetrics } = await uploadPipeFileWithMetrics(file);
        setPipeForm((f) => ({ ...f, photoUrl, clientMetrics }));
        setPipeAiResult(null);
        toastRef.current.success('Pipe photo uploaded — click "Upload & Run AI Pipe Check"');
      } catch (err) {
        toastRef.current.error(getErrorMessage(err));
      } finally {
        setUploadingPipe(false);
      }
      return;
    }

    if (field === 'cleanedPipeProofUrl') {
      setUploadingCleanedProof(true);
      try {
        const { photoUrl, clientMetrics } = await uploadPipeFileWithMetrics(file);
        setCleanedProofTarget((t) => (t ? { ...t, photoUrl, clientMetrics } : t));
        toastRef.current.success('Cleaned pipe proof photo uploaded — click "Submit Proof & Mark Cleaned"');
      } catch (err) {
        toastRef.current.error(getErrorMessage(err));
      } finally {
        setUploadingCleanedProof(false);
      }
      return;
    }

    const latField = field === 'densityPhotoUrl' ? 'densityPhotoLat' : 'temperaturePhotoLat';
    const lngField = field === 'densityPhotoUrl' ? 'densityPhotoLng' : 'temperaturePhotoLng';

    const getPos = () => new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 6000 }
      );
    });

    const fd = new FormData();
    fd.append('photo', file);
    try {
      const [up, coords] = await Promise.all([
        axiosClient.post('/pan-operations/upload-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } }),
        getPos(),
      ]);
      setSupForm((f) => ({
        ...f,
        [field]: up.data?.data?.url || '',
        [latField]: coords?.lat ?? f[latField],
        [lngField]: coords?.lng ?? f[lngField],
      }));
      toastRef.current.success(coords ? `Photo uploaded with GPS (${coords.lat}, ${coords.lng})` : 'Photo uploaded');
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraField(null);
  };

  const openCamera = async (field) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      toastRef.current.error('Camera API unavailable; use Upload Photo button.');
      return;
    }
    setCameraField(field);
    try {
      let stream = null;
      // 1. Strictly prefer the back/rear camera (environment)
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: 'environment' } },
          audio: false,
        });
      } catch {
        // 2. Enumerate cameras and explicitly select back/rear camera over front camera
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          const backCamera =
            videoInputs.find((d) => /back|rear|environment/i.test(d.label || '')) ||
            videoInputs.find((d) => !/front|user|selfie/i.test(d.label || '')) ||
            (videoInputs.length > 1 ? videoInputs[videoInputs.length - 1] : videoInputs[0]);

          if (backCamera?.deviceId) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: backCamera.deviceId } },
              audio: false,
            });
          }
        } catch {
          // ignore and try ideal environment below
        }
      }
      if (!stream) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
      }
      streamRef.current = stream;
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 100);
    } catch (err) {
      stopCamera();
      toastRef.current.error(err.message || 'Camera permission denied');
    }
  };

  const captureFromCamera = () => {
    if (!videoRef.current || !cameraField) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    canvas.getContext('2d').drawImage(videoRef.current, 0, 0);
    canvas.toBlob(async (blob) => {
      if (blob) {
        const file = new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' });
        const targetField = cameraField;
        stopCamera();
        await handlePhotoUpload(file, targetField);
      }
    }, 'image/jpeg', 0.85);
  };

  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      toastRef.current.error('Geolocation is not supported by your browser');
      return;
    }
    setGpsState((g) => ({ ...g, capturing: true }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsState({
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
          accuracyM: String(Math.round(pos.coords.accuracy)),
          status: 'Ready to register',
          capturing: false,
        });
        toastRef.current.success('GPS coordinates captured');
      },
      (err) => {
        setGpsState((g) => ({ ...g, capturing: false }));
        toastRef.current.error(err.message || 'Location permission denied');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleRegisterGps = async () => {
    if (!selectedPan || !gpsState.latitude || !gpsState.longitude) return;
    setSaving(true);
    try {
      await axiosClient.put(`/location-plots/pan-gps/${selectedPan.SaltpanId}`, {
        latitude: Number(gpsState.latitude),
        longitude: Number(gpsState.longitude),
        accuracyM: gpsState.accuracyM ? Number(gpsState.accuracyM) : null,
        locationCode: selectedPan.Location,
        plotId: selectedPan.PlotId,
      });
      setGpsState((g) => ({ ...g, status: 'Registered' }));
      toastRef.current.success(`GPS registered for ${selectedPan.PanNumber}`);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlot = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await axiosClient.delete(`/location-plots/pan-data/${deleteTarget.PlotId}`);
      toastRef.current.success('Plot removed');
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      toastRef.current.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const extractPanSeq = (pan) => {
    const name = String(pan?.PanName || pan?.PanNumber || '');
    const m = name.match(/(\d+)\s*$/);
    return m ? parseInt(m[1], 10) : Number(pan?.SaltpanId || 0);
  };

  const sortAscending = (list) => (
    [...list].sort((a, b) => extractPanSeq(a) - extractPanSeq(b) || Number(a.SaltpanId || 0) - Number(b.SaltpanId || 0))
  );

  const areaSummaries = (() => {
    const map = {};
    for (const pl of plots) {
      const code = pl.LocationCode || 'General';
      if (!map[code]) {
        map[code] = {
          areaCode: code,
          areaName: pl.LocationName || code,
          plots: [],
          invalidCount: 0,
          unapprovedCount: 0,
          maintCount: 0,
          warningAlertCount: 0,
          hasRedPlot: false,
          hasYellowPlot: false,
        };
      }
      const g = map[code];
      g.plots.push(pl);
      g.invalidCount += Number(pl.InvalidCount || 0);
      g.unapprovedCount += Number(pl.UnapprovedCount || 0);
      g.maintCount += Number(pl.MaintenanceIssueCount || 0);
      g.warningAlertCount += Number(pl.WarningAlertCount || 0);
      if (pl.PlotHealthStatus === 'RED') g.hasRedPlot = true;
      if (pl.PlotHealthStatus === 'YELLOW') g.hasYellowPlot = true;
    }
    return Object.values(map).map((a) => {
      const areaHealthStatus = (a.hasRedPlot || a.invalidCount > 0)
        ? 'RED'
        : (a.hasYellowPlot || a.unapprovedCount > 0 || a.maintCount > 0 || a.warningAlertCount > 0)
          ? 'YELLOW'
          : 'GREEN';
      const reasons = [];
      if (a.invalidCount > 0 || a.hasRedPlot) reasons.push(`Invalidation (${a.invalidCount || 1})`);
      else if (areaHealthStatus === 'YELLOW') {
        if (a.unapprovedCount > 0) reasons.push(`Unapproved (${a.unapprovedCount})`);
        if (a.maintCount > 0) reasons.push(`Maint. (${a.maintCount})`);
        if (a.warningAlertCount > 0) reasons.push(`Warnings (${a.warningAlertCount})`);
      } else {
        reasons.push('All OK');
      }
      return { ...a, areaHealthStatus, areaStatusReason: reasons.join(' · ') };
    });
  })();

  const activeAreaCode = selectedAreaView || areaSummaries[0]?.areaCode || '';
  const areaPlots = plots.filter((p) => p.LocationCode === activeAreaCode);
  const activePlot = areaPlots.find((p) => Number(p.PlotId) === Number(selectedPlotId)) || areaPlots[0] || null;

  const isTheppamPan = selectedPan?.PanCategory === 'THEPPAM';
  const showValidationColors = !isSupervisor;

  const renderAnimatedPanCell = (pan, idx, isPatthy) => {
    const shortCode = isPatthy ? `P${idx + 1}` : `T${idx + 1}`;
    const fullName = pan.PanName || pan.PanNumber;
    const hasEntry = Boolean(pan.LatestEntryId);
    const isDirtyPipe = Boolean(pan.LatestPipePhotoUrl && pan.LatestPipeAiStatus === 'DIRTY');
    const hasCleanPipe = Boolean(pan.LatestPipePhotoUrl && pan.LatestPipeAiStatus === 'CLEAN');
    const isAlert = pan.LatestValidationStatus && !['NORMAL', 'WITHIN RANGE', 'APPROVED'].includes(pan.LatestValidationStatus);
    const healthClass = isDirtyPipe
      ? 'vp-cell-invalid'
      : showValidationColors
        ? (isAlert || !hasEntry
          ? 'vp-cell-invalid'
          : (!isPatthy ? 'vp-cell-theppam' : 'vp-cell-patthy'))
        : (!isPatthy ? 'vp-cell-theppam' : 'vp-cell-patthy');
    const healthLabel = isDirtyPipe
      ? `Invalid — Dirty Pipe (${pan.LatestPipeDirtPct ?? 0}%)`
      : showValidationColors
        ? (isAlert ? 'Notice' : (!hasEntry ? 'Notice (No Daily Entry)' : 'Submitted / OK'))
        : (hasEntry ? 'Entered' : 'Pending Entry');

    return (
      <button
        key={pan.SaltpanId}
        type="button"
        onClick={() => openPanPopup(pan)}
        className={`vp-cell ${healthClass}`}
        title={`${fullName} (${healthLabel})${hasCleanPipe ? ' · Pipe: CLEAN' : ''} — Click to ${isSupervisor ? 'enter details' : 'view / configure'}`}
      >
        <span className="vp-cell-code">
          {shortCode}{hasEntry ? ' ✓' : ''}{isDirtyPipe ? ' (Dirty Pipe)' : hasCleanPipe ? ' ·Pipe' : ''}
        </span>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Daily Pan Reports — Visual Area, Plot & Grid"
        subtitle={isManager
          ? 'Build Areas, Plots & interactive Patthy/Theppam grids, define individual pan Width × Height, Vertical/Horizontal lines, and Water Level targets, then review Supervisor submissions and camera GPS evidence. Any mismatch triggers alerts to Manager, MD & PA.'
          : isSupervisor
            ? 'Click any assigned pan tile to record daily Width × Height, Vertical/Horizontal progress, Salt Production (MT), Gypsum (MT), Water Level (cm), Water Supplied (KL), Brine Density (°Bé), Temperature (°C), Water Supply & 15-day Harvest Date, plus live camera/GPS photos. All readings auto-map to Salt, Gypsum, Water & Brine modules.'
            : 'Consolidated view of all Areas, Plots, Patthy & Theppam daily grids, target vs. actual validations, GPS photo evidence, and Supervisor entries auto-mapped into Salt Production, Gypsum, Water Management & Brine Monitoring.'}
        actions={isManager && (
          <div className="flex-gap">
            <button type="button" className="btn btn-primary" onClick={() => setShowAreaBox((v) => !v)}>
              <Plus size={15} /> Add New Area
            </button>
            {plots.length > 0 && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  if (!window.confirm('Delete ALL pan data?')) return;
                  try {
                    await axiosClient.delete('/location-plots/pan-data-all');
                    toastRef.current.success('All pan data deleted');
                    await loadData();
                  } catch (err) {
                    toastRef.current.error(getErrorMessage(err));
                  }
                }}
              >
                <Trash2 size={15} /> Delete All
              </button>
            )}
          </div>
        )}
      />

      {isSupervisor && (() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const currentMonth = todayStr.slice(0, 7);
        const allAssignedPans = Object.values(plotPansMap).flat();
        const dueHarvestPans = allAssignedPans.filter((p) => {
          if (p.PanCategory !== 'PATTHY' || !p.WaterSupplyDone || !p.ExpectedHarvestDate) return false;
          return String(p.ExpectedHarvestDate).slice(0, 10) === todayStr;
        });
        const dueIntervalPans = allAssignedPans.filter((p) => {
          if (!p.LastIntervalEntryDate || !p.NextIntervalDueDate) return true;
          return String(p.NextIntervalDueDate).slice(0, 10) <= todayStr;
        });
        const duePipePans = allAssignedPans.filter((p) => {
          if (p.LatestPipeCondition === 'DIRTY') return true;
          if (!p.LastPipeInspectionDate) return true;
          return String(p.LastPipeInspectionDate).slice(0, 7) < currentMonth;
        });
        return (
          <>
            {dueHarvestPans.length > 0 && (
              <div className="card" style={{ padding: 14, background: '#fffbeb', border: '1.5px solid #f59e0b' }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#92400e', marginBottom: 6 }}>
                  15-Day Salt Harvest Reminder Today ({dueHarvestPans.length} Patthy Pan{dueHarvestPans.length > 1 ? 's' : ''} Ready for Harvest Today)
                </div>
                <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                  {dueHarvestPans.map((p) => (
                    <button
                      key={p.SaltpanId}
                      type="button"
                      onClick={() => openPanPopup(p, 'DAILY')}
                      className="btn btn-sm"
                      style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #f59e0b', fontSize: 11 }}
                    >
                      {p.Location} · {p.PanNumber} (Harvest: {String(p.ExpectedHarvestDate).slice(0, 10)})
                    </button>
                  ))}
                </div>
              </div>
            )}
            {dueIntervalPans.length > 0 && (
              <div className="card" style={{ padding: 14, background: '#eff6ff', border: '1.5px solid #3b82f6' }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#1e40af', marginBottom: 6 }}>
                  7-Day Interval Entry Reminder ({dueIntervalPans.length} Pan{dueIntervalPans.length > 1 ? 's' : ''} due for Length, Width &amp; Temperature)
                </div>
                <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                  {dueIntervalPans.slice(0, 12).map((p) => (
                    <button
                      key={p.SaltpanId}
                      type="button"
                      onClick={() => openPanPopup(p, 'INTERVAL')}
                      className="btn btn-sm"
                      style={{ background: '#dbeafe', color: '#1e40af', border: '1px solid #60a5fa', fontSize: 11 }}
                    >
                      {p.Location} · {p.PanNumber} ({p.NextIntervalDueDate ? `Due: ${String(p.NextIntervalDueDate).slice(0, 10)}` : 'Interval Pending'})
                    </button>
                  ))}
                </div>
              </div>
            )}
            {duePipePans.length > 0 && (
              <div className="card" style={{ padding: 14, background: '#fef2f2', border: '1.5px solid #ef4444' }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#991b1b', marginBottom: 6 }}>
                  Monthly Pipe Photo Reminder ({duePipePans.length} Pan{duePipePans.length > 1 ? 's' : ''} due for Monthly Pipe Photo &amp; AI Dirt Check)
                </div>
                <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                  {duePipePans.slice(0, 12).map((p) => (
                    <button
                      key={p.SaltpanId}
                      type="button"
                      onClick={() => openPanPopup(p, 'MONTHLY')}
                      className="btn btn-sm"
                      style={{
                        background: p.LatestPipeCondition === 'DIRTY' ? '#fee2e2' : '#fff1f2',
                        color: '#991b1b',
                        border: '1px solid #f87171',
                        fontSize: 11,
                      }}
                    >
                      {p.Location} · {p.PanNumber} ({p.LatestPipeCondition === 'DIRTY' ? 'DIRTY — Clean & Re-Upload' : 'Upload Monthly Pipe Photo'})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        );
      })()}

      {isManager && showAreaBox && (
        <form onSubmit={handleStartAreaSetup} className="card" style={{ padding: 16, borderLeft: '4px solid #0d9488' }}>
          <div className="flex-gap" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div className="form-group" style={{ flex: 1, minWidth: 240 }}>
              <label className="form-label">Enter New Area Name *</label>
              <input className="form-control" autoFocus required placeholder="e.g. TSM-1, TSM-2, SBM-1, KKS" value={newAreaName} onChange={(e) => setNewAreaName(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-teal">Next: Add Plots</button>
            <button type="button" className="btn btn-outline" onClick={() => setShowAreaBox(false)}>Cancel</button>
          </div>
        </form>
      )}

      {isManager && activeAreaForSetup && (
        <form onSubmit={handleConfirmPlots} className="card" style={{ padding: 20, border: '2px solid #0d9488' }}>
          <div className="flex-gap" style={{ justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                <MapPin size={16} style={{ display: 'inline', marginRight: 6 }} />
                Area: {activeAreaForSetup} — Plot Setup
              </h3>
              <p className="text-muted" style={{ fontSize: 12, margin: 0 }}>Specify how many plots and enter Patthy &amp; Theppam counts.</p>
            </div>
            <div className="form-group" style={{ width: 180 }}>
              <label className="form-label">How many plots?</label>
              <input type="number" min="1" max="30" className="form-control" value={plotCount} onChange={(e) => handlePlotCountChange(e.target.value)} />
            </div>
          </div>

          <div className="table-wrap mb-4">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Plot Name *</th>
                  <th>No. of Patthy *</th>
                  <th>No. of Theppam</th>
                </tr>
              </thead>
              <tbody>
                {plotRows.map((row, idx) => (
                  <tr key={idx}>
                    <td>{idx + 1}</td>
                    <td><input className="form-control" required placeholder={`Plot ${idx + 1}`} value={row.plotName} onChange={(e) => { const c = [...plotRows]; c[idx].plotName = e.target.value; setPlotRows(c); }} /></td>
                    <td><input type="number" min="0" className="form-control" required placeholder="29" value={row.patthyCount} onChange={(e) => { const c = [...plotRows]; c[idx].patthyCount = e.target.value; setPlotRows(c); }} /></td>
                    <td><input type="number" min="0" className="form-control" placeholder="24" value={row.theppamCount} onChange={(e) => { const c = [...plotRows]; c[idx].theppamCount = e.target.value; setPlotRows(c); }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setActiveAreaForSetup('')}>Cancel</button>
            <button type="submit" className="btn btn-teal" disabled={saving}>
              <Check size={15} /> {saving ? 'Generating Grid...' : 'Confirm & Show Visual Grid'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="card" style={{ padding: 32, textAlign: 'center' }}>Loading visual pan grids...</div>
      ) : plots.length === 0 ? (
        <div className="card" style={{ padding: 36, textAlign: 'center', color: '#64748b' }}>
          <Grid size={36} style={{ margin: '0 auto 10px', opacity: 0.5 }} />
          <div style={{ fontWeight: 600 }}>No Pan Data Available</div>
          <div style={{ fontSize: 13 }}>
            {isSupervisor
              ? 'Ask your Manager to assign location plots to you in Pan Assignments.'
              : 'Click + Add New Area above to create an area, plots, and interactive Patthy & Theppam grids.'}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 1. All Areas Strip (matching Reference Layout) */}
          <div className="card">
            <div className="card-header" style={{ padding: '8px 12px' }}>
              <span className="card-title"><Layers size={15} /> All Areas</span>
              {showValidationColors && (
                <div className="area-legend-inline">
                  <span className="plot-legend-item is-green"><i /> OK</span>
                  <span className="plot-legend-item is-yellow"><i /> Warning</span>
                  <span className="plot-legend-item is-red"><i /> Invalid</span>
                </div>
              )}
            </div>
            <div className="card-body" style={{ padding: '8px 10px' }}>
              <div className="dash-area-grid">
                {areaSummaries.map((a) => {
                  const areaDisplayName = a.areaName && a.areaName !== a.areaCode
                    ? `${a.areaCode} — ${a.areaName}`
                    : a.areaCode;
                  const areaHealthClass = showValidationColors
                    ? (a.areaHealthStatus === 'RED'
                      ? 'area-red'
                      : a.areaHealthStatus === 'YELLOW'
                        ? 'area-yellow'
                        : 'area-green')
                    : '';
                  return (
                    <button
                      key={a.areaCode}
                      type="button"
                      className={`dash-area-tile dash-area-name-tile ${areaHealthClass} ${activeAreaCode === a.areaCode ? 'is-active' : ''}`}
                      onClick={() => {
                        setSelectedAreaView(a.areaCode);
                        const firstPlot = a.plots[0];
                        setSelectedPlotId(firstPlot ? firstPlot.PlotId : null);
                      }}
                      title={showValidationColors ? `${areaDisplayName}: ${a.areaStatusReason}` : areaDisplayName}
                    >
                      <span className="dash-area-code">{areaDisplayName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. Selected Area Plots Card (Matching Reference Pic) */}
          <div className="card">
            <div className="card-header">
              <span className="card-title"><MapPin size={15} /> {activeAreaCode} — Plots ({areaPlots.length})</span>
              {isManager && activeAreaCode && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setActiveAreaForSetup(activeAreaCode)}>
                  <Plus size={13} /> Add More Plots
                </button>
              )}
            </div>
            <div className="card-body space-y-3">
              {showValidationColors && (
                <div className="plot-legend-strip">
                  <span className="plot-legend-item is-green"><i /> All OK</span>
                  <span className="plot-legend-item is-yellow"><i /> Warning (Manager Unapproved / Machinery Maint.)</span>
                  <span className="plot-legend-item is-red"><i /> Supervisor Invalidation</span>
                </div>
              )}

              <div className="dash-plot-grid">
                {areaPlots.map((pl) => {
                  const statusClass = showValidationColors
                    ? (pl.PlotHealthStatus === 'RED'
                      ? 'plot-red'
                      : pl.PlotHealthStatus === 'YELLOW'
                        ? 'plot-yellow'
                        : 'plot-green')
                    : '';
                  const isPlotSelected = Number(activePlot?.PlotId) === Number(pl.PlotId);
                  return (
                    <button
                      key={pl.PlotId}
                      type="button"
                      className={`dash-plot-tile ${statusClass} ${isPlotSelected ? 'is-active' : ''}`}
                      onClick={() => setSelectedPlotId(pl.PlotId)}
                      title={showValidationColors ? (pl.StatusReason || 'All OK') : `Open ${pl.PlotName} grid`}
                    >
                      <div className="dash-area-tile-top">
                        <span className="dash-plot-name">{pl.PlotName}</span>
                        {showValidationColors ? (
                          <span className={`plot-status-pill ${statusClass}`}>
                            {pl.PlotHealthStatus === 'RED'
                              ? 'Invalid'
                              : pl.PlotHealthStatus === 'YELLOW'
                                ? 'Warning'
                                : 'OK'}
                          </span>
                        ) : (
                          <span className="dash-area-badge">P:{pl.PatthyCount ?? 0} · T:{pl.TheppamCount ?? 0}</span>
                        )}
                      </div>
                      <div className="plot-status-reason">
                        {showValidationColors
                          ? (pl.StatusReason || 'All OK')
                          : `Click to enter daily readings (${(pl.PatthyCount ?? 0) + (pl.TheppamCount ?? 0)} pans)`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 3. Selected Plot Animated Virtual Grid (Entry by Supervisor / View & Configure by Manager & MD) */}
          {activePlot && (() => {
            const allPans = plotPansMap[activePlot.PlotId] || [];
            const theppamPans = sortAscending(allPans.filter((p) => p.PanCategory === 'THEPPAM'));
            const patthyPans = sortAscending(allPans.filter((p) => p.PanCategory !== 'THEPPAM'));
            const tRows = Math.ceil(theppamPans.length / 4);
            const pRows = Math.ceil(patthyPans.length / 4);
            const totalRows = Math.max(1, tRows + pRows);
            const targetPx = Math.max(18, Math.min(34, Math.floor(420 / totalRows)));
            const fontPx = targetPx < 22 ? 10.5 : 12;

            return (
              <div className="card">
                <div className="card-header">
                  <div>
                    <span className="card-title">
                      <Grid size={15} /> {activePlot.LocationCode} — {activePlot.PlotName} (Animated Saltpan Grid)
                    </span>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                      {isSupervisor
                        ? 'Click any Theppam (T) or Patthy (P) cell to submit / update daily measurements and camera GPS photos.'
                        : 'Click any Theppam (T) or Patthy (P) cell to view Supervisor records, photos & GPS, or set Manager targets.'}
                    </div>
                  </div>
                  <div className="flex-gap">
                    {isManager && (
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(activePlot)}>
                        <Trash2 size={13} /> Delete Plot
                      </button>
                    )}
                  </div>
                </div>

                <div className="card-body">
                  {allPans.length === 0 ? (
                    <div className="state-box-sm">No Theppam or Patthy pans found for this plot.</div>
                  ) : (
                    <div>
                      <div className="vp-top-meta">
                        <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                          {theppamPans.length > 0 && (
                            <span className="vp-meta-tag is-theppam">THEPPAM: T1–T{theppamPans.length}</span>
                          )}
                          {patthyPans.length > 0 && (
                            <span className="vp-meta-tag is-patthy">PATTHY: P1–P{patthyPans.length}</span>
                          )}
                        </div>
                        <div className="area-legend-inline">
                          {showValidationColors ? (
                            <>
                              <span className="plot-legend-item is-green"><i /> OK / Submitted</span>
                              <span className="plot-legend-item is-red"><i /> Invalid</span>
                            </>
                          ) : (
                            <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                              ✓ indicates entry submitted
                            </span>
                          )}
                        </div>
                      </div>

                      <div
                        className="vp-basin"
                        style={{
                          '--vp-cell-h': `min(${targetPx}px, calc((100vh - 220px) / ${totalRows}))`,
                          '--vp-cell-font': `${fontPx}px`,
                        }}
                      >
                        {theppamPans.length > 0 && (
                          <div className="vp-zone vp-zone-theppam">
                            <div className="vp-grid-4">
                              {theppamPans.map((pan, i) => renderAnimatedPanCell(pan, i, false))}
                              {Array.from({ length: (4 - (theppamPans.length % 4)) % 4 }).map((_, idx) => (
                                <div key={`t-pad-${idx}`} className="vp-cell vp-cell-empty is-theppam" />
                              ))}
                            </div>
                          </div>
                        )}

                        {patthyPans.length > 0 && (
                          <div className={`vp-zone vp-zone-patthy ${theppamPans.length > 0 ? 'has-merged-seam' : ''}`}>
                            <div className="vp-grid-4">
                              {patthyPans.map((pan, i) => renderAnimatedPanCell(pan, i, true))}
                              {Array.from({ length: (4 - (patthyPans.length % 4)) % 4 }).map((_, idx) => (
                                <div key={`p-pad-${idx}`} className="vp-cell vp-cell-empty is-patthy" />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Popup Modal on Tile Click (All Roles) */}
      <Modal
        isOpen={Boolean(selectedPan)}
        onClose={() => { if (!saving) setSelectedPan(null); }}
        title={`${selectedPan?.PanName || ''} (${selectedPan?.PanNumber || ''})`}
      >
        <div className="space-y-4">
          {/* Manager Target Summary (Hidden from Supervisors) */}
          {!isSupervisor && (
            <div style={{ padding: 12, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 13 }}>
              <strong>Manager Target:</strong>{' '}
              Width: <strong>{selectedPan?.PanWidthM ?? '—'} m</strong> · Height: <strong>{selectedPan?.PanHeightM ?? '—'} m</strong>
              {!isTheppamPan && (
                <>
                  {' · '}Vertical Lines: <strong>{selectedPan?.VerticalLines ?? '—'}</strong> · Horizontal Lines: <strong>{selectedPan?.HorizontalLines ?? '—'}</strong>
                </>
              )}
            </div>
          )}

          {/* GPS Location Registration Card (Hidden for MD view-only) */}
          {!isMd && (
          <div style={{ padding: 12, borderRadius: 8, background: '#f0f9ff', border: '1px solid #bae6fd', fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ color: '#0369a1' }}><MapPin size={14} style={{ display: 'inline', marginRight: 4 }} /> GPS Location Registration</strong>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: gpsState.status === 'Registered' ? '#dcfce7' : gpsState.status === 'Ready to register' ? '#fef9c3' : '#e2e8f0',
                  color: gpsState.status === 'Registered' ? '#166534' : gpsState.status === 'Ready to register' ? '#854d0e' : '#475569',
                }}
              >
                {gpsState.status}
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 10, fontSize: 12 }}>
              <div><span className="text-muted">Latitude:</span> <strong>{gpsState.latitude || '—'}</strong></div>
              <div><span className="text-muted">Longitude:</span> <strong>{gpsState.longitude || '—'}</strong></div>
              <div><span className="text-muted">Accuracy:</span> <strong>{gpsState.accuracyM ? `${gpsState.accuracyM} m` : '—'}</strong></div>
            </div>
            {gpsState.latitude && gpsState.longitude && (
              <div style={{ marginBottom: 10 }}>
                <iframe
                  title="Pan GPS Preview"
                  width="100%"
                  height="160"
                  style={{ border: '1px solid #cbd5e1', borderRadius: 8 }}
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${Number(gpsState.longitude) - 0.004}%2C${Number(gpsState.latitude) - 0.004}%2C${Number(gpsState.longitude) + 0.004}%2C${Number(gpsState.latitude) + 0.004}&layer=mapnik&marker=${gpsState.latitude}%2C${gpsState.longitude}`}
                />
                <a
                  href={`https://www.google.com/maps?q=${gpsState.latitude},${gpsState.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 11, color: '#0284c7', textDecoration: 'underline' }}
                >
                  Open Marker in Google Maps
                </a>
              </div>
            )}
            {canRegisterGps && (
              editingGps ? (
                <div className="flex-gap">
                  <button type="button" className="btn btn-outline btn-sm" disabled={gpsState.capturing || saving} onClick={handleCaptureGps}>
                    <MapPin size={13} /> {gpsState.capturing ? 'Capturing GPS...' : 'Capture Current GPS Location'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!gpsState.latitude || !gpsState.longitude || saving}
                    onClick={async () => { await handleRegisterGps(); setEditingGps(false); }}
                  >
                    Register Location
                  </button>
                  {selectedPan?.Latitude != null && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingGps(false)}>Cancel</button>
                  )}
                </div>
              ) : (
                <div className="flex-gap">
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingGps(true)}>
                    <Edit3 size={13} /> Edit GPS
                  </button>
                </div>
              )
            )}
          </div>
          )}

          {/* Alter Pan Name (Manager & MD) */}
          {canRegisterGps && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!alterPanName.trim() || saving) return;
                setSaving(true);
                try {
                  await axiosClient.put(`/location-plots/pan-name/${selectedPan.SaltpanId}`, { panName: alterPanName.trim() });
                  toastRef.current.success('Pan name updated');
                  setSelectedPan(null);
                  await loadData();
                } catch (err) {
                  toastRef.current.error(getErrorMessage(err));
                } finally {
                  setSaving(false);
                }
              }}
              style={{ padding: 10, border: '1px solid #cbd5e1', borderRadius: 8, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}
            >
              <div className="form-group" style={{ flex: 1, minWidth: 200 }}>
                <label className="form-label">Alter {isTheppamPan ? 'Theppam' : 'Patthy'} Name</label>
                <input className="form-control" required value={alterPanName} onChange={(e) => setAlterPanName(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-outline btn-sm" disabled={saving}>Save Name</button>
            </form>
          )}

          {/* Manager Form (One-time set, then Edit button) */}
          {isManager && (
            editingDim ? (
              <form onSubmit={handleSaveDimensions} style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
                Manager — Set Width, Height{isTheppamPan ? '' : ' & Line Counts'}
              </div>
              <div className="form-grid mb-3">
                <div className="form-group">
                  <label className="form-label"><Ruler size={12} style={{ display: 'inline' }} /> Width (m) *</label>
                  <input type="number" step="0.01" min="0.1" required className="form-control" value={dimForm.panWidthM} onChange={(e) => setDimForm({ ...dimForm, panWidthM: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label"><Ruler size={12} style={{ display: 'inline' }} /> Height (m) *</label>
                  <input type="number" step="0.01" min="0.1" required className="form-control" value={dimForm.panHeightM} onChange={(e) => setDimForm({ ...dimForm, panHeightM: e.target.value })} />
                </div>
                {!isTheppamPan && (
                  <>
                    <div className="form-group">
                      <label className="form-label">Vertical Line Count</label>
                      <input type="number" min="0" className="form-control" value={dimForm.verticalLines} onChange={(e) => setDimForm({ ...dimForm, verticalLines: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Horizontal Line Count</label>
                      <input type="number" min="0" className="form-control" value={dimForm.horizontalLines} onChange={(e) => setDimForm({ ...dimForm, horizontalLines: e.target.value })} />
                    </div>
                  </>
                )}
              </div>
              <div className="flex-gap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={dimForm.applyToPlot} onChange={(e) => setDimForm({ ...dimForm, applyToPlot: e.target.checked })} />
                  Apply to all {selectedPan?.PanCategory} in this Plot
                </label>
                <div className="flex-gap">
                  {selectedPan?.PanWidthM && selectedPan?.PanHeightM && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingDim(false)}>Cancel</button>
                  )}
                  <button type="submit" className="btn btn-teal btn-sm" disabled={saving}>{saving ? 'Saving...' : 'Save Target'}</button>
                </div>
              </div>
            </form>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingDim(true)}>
                  <Edit3 size={13} /> Edit Width / Height{isTheppamPan ? '' : ' / Lines'}
                </button>
              </div>
            )
          )}

          {/* Supervisor Entry Section: Daily Entry vs 7-Day Interval Entry */}
          {isSupervisor && (
            <div className="space-y-3">
              <div className="flex-gap" style={{ borderBottom: '1px solid #e2e8f0', paddingBottom: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${entryMode === 'DAILY' ? 'btn-teal' : 'btn-outline'}`}
                  onClick={() => setEntryMode('DAILY')}
                >
                  1. Daily Entry
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${entryMode === 'INTERVAL' ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setEntryMode('INTERVAL')}
                >
                  2. Interval Entry (Once in 7 Days)
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${entryMode === 'MONTHLY' ? 'btn-danger' : 'btn-outline'}`}
                  onClick={() => setEntryMode('MONTHLY')}
                >
                  3. Monthly Entry (Pipe Photo &amp; AI Check)
                </button>
              </div>

              {entryMode === 'DAILY' && (selectedPan?.LatestEntryId && !editingEntryId ? (
                <div style={{ padding: 12, borderRadius: 8, background: '#f8fafc', border: '1px solid #cbd5e1', fontSize: 13, color: '#334155', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <strong>Today&apos;s Daily Entry Submitted</strong> — Click Edit to update today&apos;s daily readings.
                  </div>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingEntryId(selectedPan.LatestEntryId)}>
                    <Edit3 size={13} /> Edit Daily Entry
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSaveSupervisorEntry} style={{ padding: 12, border: '1px solid #0d9488', borderRadius: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10, color: '#0f766e' }}>
                    Daily Entry — Readings &amp; Photo Evidence
                  </div>
                  <div className="form-grid mb-3">
                    <div className="form-group">
                      <label className="form-label">Entry Date *</label>
                      <input type="date" required className="form-control" value={supForm.entryDate} onChange={(e) => setSupForm({ ...supForm, entryDate: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Salt Production (MT)</label>
                      <input type="number" step="0.01" min="0" className="form-control" value={supForm.harvestedSaltMT} onChange={(e) => setSupForm({ ...supForm, harvestedSaltMT: e.target.value })} />
                    </div>
                    {!isTheppamPan && (
                      <>
                        <div className="form-group">
                          <label className="form-label">Horizontal Lines</label>
                          <input type="number" min="0" className="form-control" value={supForm.completedHorizontalLines} onChange={(e) => setSupForm({ ...supForm, completedHorizontalLines: e.target.value })} />
                        </div>
                        <div className="form-group">
                          <label className="form-label">Vertical Lines</label>
                          <input type="number" min="0" className="form-control" value={supForm.completedVerticalLines} onChange={(e) => setSupForm({ ...supForm, completedVerticalLines: e.target.value })} />
                        </div>
                      </>
                    )}
                    <div className="form-group">
                      <label className="form-label">Water Depth (cm) *</label>
                      <input type="number" step="0.1" min="0" required className="form-control" placeholder="e.g. 15" value={supForm.waterLevelCm} onChange={(e) => setSupForm({ ...supForm, waterLevelCm: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Whether Water Is Supplied *</label>
                      <select
                        className="form-control"
                        value={supForm.waterSupplyDone ? 'YES' : 'NO'}
                        onChange={(e) => setSupForm({ ...supForm, waterSupplyDone: e.target.value === 'YES' })}
                      >
                        <option value="NO">No</option>
                        <option value="YES">Yes (Water Supplied)</option>
                      </select>
                    </div>
                    {supForm.waterSupplyDone && (
                      <div className="form-group">
                        <label className="form-label">Water Supplied Date *</label>
                        <input
                          type="date"
                          className="form-control"
                          required
                          value={supForm.waterSuppliedDate}
                          onChange={(e) => setSupForm({ ...supForm, waterSuppliedDate: e.target.value })}
                        />
                      </div>
                    )}
                    <div className="form-group">
                      <label className="form-label">Gypsum Collected (MT)</label>
                      <input type="number" step="0.01" min="0" className="form-control" value={supForm.gypsumMT} onChange={(e) => setSupForm({ ...supForm, gypsumMT: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Brine Density (°Bé) *</label>
                      <input type="number" step="0.1" required className="form-control" value={supForm.currentDegree} onChange={(e) => setSupForm({ ...supForm, currentDegree: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Photo 1 (Density Evidence) *</label>
                      <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => openCamera('densityPhotoUrl')}>
                          <Camera size={13} /> Open Camera
                        </button>
                        <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                          Upload Photo
                          <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'densityPhotoUrl')} />
                        </label>
                      </div>
                      {supForm.densityPhotoUrl && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                          <img src={supForm.densityPhotoUrl} alt="Density preview" style={{ width: 42, height: 42, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                          <span style={{ fontSize: 11, color: '#0369a1' }}>
                            Uploaded {supForm.densityPhotoLat != null ? `(${supForm.densityPhotoLat}, ${supForm.densityPhotoLng})` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="form-group">
                      <label className="form-label">Photo 2 (Site / Temperature Evidence) *</label>
                      <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => openCamera('temperaturePhotoUrl')}>
                          <Camera size={13} /> Open Camera
                        </button>
                        <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                          Upload Photo
                          <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'temperaturePhotoUrl')} />
                        </label>
                      </div>
                      {supForm.temperaturePhotoUrl && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                          <img src={supForm.temperaturePhotoUrl} alt="Site photo preview" style={{ width: 42, height: 42, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                          <span style={{ fontSize: 11, color: '#0369a1' }}>
                            Uploaded {supForm.temperaturePhotoLat != null ? `(${supForm.temperaturePhotoLat}, ${supForm.temperaturePhotoLng})` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                    {selectedPan?.PanCategory === 'PATTHY' && supForm.waterSupplyDone && supForm.waterSuppliedDate && (() => {
                      const d = new Date(supForm.waterSuppliedDate);
                      d.setUTCDate(d.getUTCDate() + 15);
                      const harvStr = d.toISOString().slice(0, 10);
                      return (
                        <div className="form-group full" style={{ padding: '8px 12px', background: '#fffbeb', border: '1px solid #f59e0b', borderRadius: 8, fontSize: 12, color: '#92400e' }}>
                          <strong>15-Day Salt Harvest Reminder Date:</strong> {harvStr} (15 days after {supForm.waterSuppliedDate})
                        </div>
                      );
                    })()}
                    <div className="form-group full">
                      <label className="form-label">Remarks</label>
                      <input className="form-control" value={supForm.remarks} onChange={(e) => setSupForm({ ...supForm, remarks: e.target.value })} />
                    </div>
                  </div>
                  <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn btn-teal" disabled={saving}>{saving ? 'Submitting...' : 'Submit Daily Entry'}</button>
                  </div>
                </form>
              ))}

              {entryMode === 'INTERVAL' && (selectedPan?.TodayIntervalEntryId && !editingIntervalEntryId ? (
                <div style={{ padding: 12, borderRadius: 8, background: '#eff6ff', border: '1px solid #93c5fd', fontSize: 13, color: '#1e3a8a', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <strong>Today&apos;s Interval Entry Submitted</strong> — Next 7-day reminder due: {selectedPan?.NextIntervalDueDate ? String(selectedPan.NextIntervalDueDate).slice(0, 10) : 'In 7 days'}.
                  </div>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingIntervalEntryId(selectedPan.TodayIntervalEntryId)}>
                    <Edit3 size={13} /> Edit Interval Entry
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSaveIntervalEntry} style={{ padding: 12, border: '1px solid #2563eb', borderRadius: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: 13, color: '#1d4ed8' }}>
                      Interval Entry (Once in 7 Days) — Dimensions &amp; Temperature
                    </span>
                    <span style={{ fontSize: 11.5, color: '#475569' }}>
                      {selectedPan?.LastIntervalEntryDate
                        ? `Last: ${String(selectedPan.LastIntervalEntryDate).slice(0, 10)} · Next Due: ${String(selectedPan.NextIntervalDueDate || '').slice(0, 10)}`
                        : 'Reminded once every 7 days'}
                    </span>
                  </div>
                  <div className="form-grid mb-3">
                    <div className="form-group">
                      <label className="form-label">Entry Date *</label>
                      <input type="date" required className="form-control" value={intervalForm.entryDate} onChange={(e) => setIntervalForm({ ...intervalForm, entryDate: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Length (m) *</label>
                      <input type="number" step="0.01" min="0.1" required className="form-control" value={intervalForm.panHeightM} onChange={(e) => setIntervalForm({ ...intervalForm, panHeightM: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Width (m) *</label>
                      <input type="number" step="0.01" min="0.1" required className="form-control" value={intervalForm.panWidthM} onChange={(e) => setIntervalForm({ ...intervalForm, panWidthM: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Temperature (°C) *</label>
                      <input type="number" step="0.1" required className="form-control" value={intervalForm.temperatureC} onChange={(e) => setIntervalForm({ ...intervalForm, temperatureC: e.target.value })} />
                    </div>
                  </div>
                  <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Submitting...' : 'Submit Interval Entry'}</button>
                  </div>
                </form>
              ))}

              {entryMode === 'MONTHLY' && (
                <form onSubmit={handleSavePipeInspection} style={{ padding: 12, border: '1px solid #dc2626', borderRadius: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: 13, color: '#991b1b' }}>
                      Monthly Pipe Entry (Once a Month) — AI Dirt Detection
                    </span>
                    <span style={{ fontSize: 11.5, color: '#475569' }}>
                      {selectedPan?.LastPipeInspectionDate
                        ? `Last Checked: ${String(selectedPan.LastPipeInspectionDate).slice(0, 10)} · Next Due: ${String(selectedPan.NextPipeInspectionDueDate || '').slice(0, 10)}`
                        : 'Monthly reminder active'}
                    </span>
                  </div>

                  {selectedPan?.LatestPipeCondition === 'DIRTY' && !pipeAiResult && (
                    <div className="alert-banner danger mb-3" style={{ fontSize: 12.5 }}>
                      <strong>Action Required:</strong> The last pipe inspection detected DIRT ({selectedPan.LatestPipeDirtPct ?? 0}%). Please clean the pipe and upload a clean photo.
                    </div>
                  )}

                  {pipeAiResult && (
                    <div className={`alert-banner ${pipeAiResult.AiStatus === 'DIRTY' ? 'danger' : 'success'} mb-3`} style={{ fontSize: 12.5, display: 'block' }}>
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>
                        AI Verdict: {pipeAiResult.AiStatus === 'DIRTY' ? 'PIPE IS DIRTY — CLEAN REQUIRED' : 'PIPE IS CLEAN'} ({pipeAiResult.DirtPercentage}% dirt · {pipeAiResult.ConfidencePct}% confidence)
                      </div>
                      <div>{pipeAiResult.DetectedDetails}</div>
                      <div style={{ marginTop: 4, fontWeight: 600 }}>{pipeAiResult.ActionRecommendation}</div>
                    </div>
                  )}

                  <div className="form-grid mb-3">
                    <div className="form-group">
                      <label className="form-label">Inspection Date *</label>
                      <input
                        type="date"
                        required
                        className="form-control"
                        value={pipeForm.inspectionDate}
                        onChange={(e) => setPipeForm({ ...pipeForm, inspectionDate: e.target.value })}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Pipe Photo *</label>
                      <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => openCamera('pipePhotoUrl')} disabled={uploadingPipe}>
                          <Camera size={13} /> Open Camera
                        </button>
                        <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                          Upload Pipe Photo
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            style={{ display: 'none' }}
                            disabled={uploadingPipe}
                            onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'pipePhotoUrl')}
                          />
                        </label>
                      </div>
                      {uploadingPipe && <div className="text-muted" style={{ fontSize: 11, marginTop: 4 }}>Uploading photo...</div>}
                      {pipeForm.photoUrl && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                          <img src={pipeForm.photoUrl} alt="Pipe preview" style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} />
                          <span style={{ fontSize: 11, color: '#0f766e', fontWeight: 600 }}>Ready for AI dirt inspection</span>
                        </div>
                      )}
                    </div>
                    <div className="form-group full">
                      <label className="form-label">Remarks (Optional)</label>
                      <input
                        className="form-control"
                        placeholder="e.g. Inlet pipe near valve / After cleaning..."
                        value={pipeForm.remarks}
                        onChange={(e) => setPipeForm({ ...pipeForm, remarks: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn btn-primary" disabled={saving || uploadingPipe}>
                      {saving ? 'Analyzing with AI...' : 'Upload & Run AI Pipe Check'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Monthly Pipe Inspections & AI Dirt Detection Results (only rendered when uploaded photos exist) */}
          {(() => {
            const uploadedPipeInspections = (pipeInspections || []).filter((pi) => Boolean(pi?.PhotoUrl && String(pi.PhotoUrl).trim()));
            if (!recordsLoading && uploadedPipeInspections.length === 0) return null;
            const latestIsDirty = uploadedPipeInspections[0]?.AiStatus === 'DIRTY';
            return (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {selectedPan?.PanNumber || 'Pan'} — Monthly Pipe Details (AI Dirt Detection)
                  </div>
                  {latestIsDirty && (
                    <span className="status-badge badge-danger" style={{ fontWeight: 800 }}>
                      INVALID: Dirty Pipe ({uploadedPipeInspections[0].DirtPercentage}% dirt)
                    </span>
                  )}
                </div>
                {latestIsDirty && (
                  <div className="alert-banner danger mb-2" style={{ fontSize: 12 }}>
                    <strong>INVALID — Pipe Cleaning Required:</strong> Latest pipe inspection for {selectedPan?.PanNumber} detected DIRT ({uploadedPipeInspections[0].DirtPercentage}%). Clean the pipe and upload a fresh clean photo.
                  </div>
                )}
                {recordsLoading ? (
                  <div className="text-muted" style={{ fontSize: 12 }}>Loading pipe inspections...</div>
                ) : (
                  <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                    <table className="erp-table" style={{ fontSize: 12 }}>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Pipe Photo</th>
                          <th>AI Verdict</th>
                          <th>Dirt %</th>
                          <th>AI Detected Details &amp; Action</th>
                          <th>Supervisor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {uploadedPipeInspections.map((pi) => (
                          <tr key={pi.InspectionId} style={{ background: pi.AiStatus === 'DIRTY' ? '#fef2f2' : '#f0fdf4' }}>
                            <td>{String(pi.InspectionDate).slice(0, 10)}</td>
                            <td>
                              <button
                                type="button"
                                onClick={() => setPhotoViewer({ title: `Pipe Inspection (${pi.AiStatus}) — ${selectedPan?.PanNumber}`, url: pi.PhotoUrl, lat: null, lng: null })}
                                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, color: '#2563eb', textDecoration: 'underline', fontSize: 11 }}
                              >
                                <img src={pi.PhotoUrl} alt="Pipe" style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                                <span>View Photo</span>
                              </button>
                            </td>
                            <td>
                              <span className={`status-badge ${pi.AiStatus === 'DIRTY' ? 'badge-danger' : 'badge-success'}`}>
                                {pi.AiStatus}
                              </span>
                            </td>
                            <td><strong>{pi.DirtPercentage}%</strong></td>
                            <td>
                              <div style={{ fontSize: 11.5 }}>{pi.DetectedDetails}</div>
                              <div style={{ fontSize: 11, fontWeight: 600, color: pi.AiStatus === 'DIRTY' ? '#b91c1c' : '#166534', marginTop: 2 }}>
                                {pi.ActionRecommendation}
                              </div>
                              {isSupervisor && pi.AiStatus === 'DIRTY' && !pi.SupervisorCleaned && (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm mt-1"
                                  disabled={saving}
                                  onClick={() => setCleanedProofTarget({
                                    inspectionId: pi.InspectionId,
                                    inspectionDate: String(pi.InspectionDate).slice(0, 10),
                                    photoUrl: '',
                                    clientMetrics: null,
                                    remarks: '',
                                  })}
                                >
                                  Mark Pipe Cleaned
                                </button>
                              )}
                              {pi.SupervisorCleaned && (
                                <div className="flex-gap mt-1" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                                  <span className="status-badge badge-info">Cleaned Noted</span>
                                  {pi.CleanedProofPhotoUrl && (
                                    <button
                                      type="button"
                                      onClick={() => setPhotoViewer({ title: `Cleaned Proof — ${selectedPan?.PanNumber}`, url: pi.CleanedProofPhotoUrl, lat: null, lng: null })}
                                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#0f766e', textDecoration: 'underline', fontSize: 11, fontWeight: 600 }}
                                    >
                                      View Proof Photo
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td>{pi.UploadedByName || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {isSupervisor && cleanedProofTarget && (
                  <form onSubmit={handleMarkPipeCleaned} className="mt-3" style={{ padding: 12, borderRadius: 8, background: '#f0fdfa', border: '1.5px solid #0d9488' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 13, color: '#0f766e' }}>
                        Upload Cleaned Pipe Photo as Proof ({cleanedProofTarget.inspectionDate})
                      </strong>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setCleanedProofTarget(null)} disabled={saving}>
                        Cancel
                      </button>
                    </div>
                    <div className="form-grid mb-2">
                      <div className="form-group">
                        <label className="form-label">Cleaned Pipe Photo Proof *</label>
                        <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => openCamera('cleanedPipeProofUrl')} disabled={uploadingCleanedProof}>
                            <Camera size={13} /> Open Camera
                          </button>
                          <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                            Upload Proof Photo
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              style={{ display: 'none' }}
                              disabled={uploadingCleanedProof}
                              onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'cleanedPipeProofUrl')}
                            />
                          </label>
                        </div>
                        {uploadingCleanedProof && <div className="text-muted" style={{ fontSize: 11, marginTop: 4 }}>Uploading proof photo...</div>}
                        {cleanedProofTarget.photoUrl && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                            <img src={cleanedProofTarget.photoUrl} alt="Cleaned pipe proof preview" style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} />
                            <span style={{ fontSize: 11, color: '#0f766e', fontWeight: 600 }}>Proof photo ready</span>
                          </div>
                        )}
                      </div>
                      <div className="form-group">
                        <label className="form-label">Cleaning Remarks (Optional)</label>
                        <input
                          className="form-control"
                          placeholder="e.g. Mud flushed and valve pipe cleared"
                          value={cleanedProofTarget.remarks}
                          onChange={(e) => setCleanedProofTarget((t) => (t ? { ...t, remarks: e.target.value } : t))}
                        />
                      </div>
                    </div>
                    <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
                      <button type="submit" className="btn btn-teal btn-sm" disabled={saving || uploadingCleanedProof || !cleanedProofTarget.photoUrl}>
                        {saving ? 'Verifying & Saving...' : 'Submit Proof & Mark Pipe Cleaned'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })()}

          {/* All Data Records & Photo Evidence (Visible to All Roles) */}
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>All Recorded Entries &amp; Photo Evidence</div>
            {recordsLoading ? (
              <div className="text-muted" style={{ fontSize: 12 }}>Loading records...</div>
            ) : panRecords.length === 0 ? (
              <div className="text-muted" style={{ fontSize: 12 }}>No supervisor entries recorded for this pan yet.</div>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
                <table className="erp-table" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>L × W</th>
                      {!isTheppamPan && <th>V / H Lines</th>}
                      <th>Water Depth</th>
                      <th>Salt (MT)</th>
                      <th>Gypsum (MT)</th>
                      <th>Density &amp; Photo</th>
                      <th>Temp &amp; Photo</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {panRecords.map((rec) => {
                      const recAlert = rec.ValidationStatus && !['NORMAL', 'WITHIN RANGE', 'APPROVED'].includes(rec.ValidationStatus);
                      return (
                        <tr
                          key={rec.PanEntryId}
                          style={showValidationColors ? { background: recAlert ? '#fef2f2' : '#f0fdf4' } : undefined}
                        >
                          <td>{String(rec.EntryDate).slice(0, 10)}</td>
                          <td>
                            <span className={`status-badge ${rec.EntryType === 'INTERVAL' ? 'badge-info' : 'badge-neutral'}`} style={{ fontSize: 10 }}>
                              {rec.EntryType || 'DAILY'}
                            </span>
                          </td>
                          <td>{rec.PanHeightM ?? '-'} × {rec.PanWidthM ?? '-'}</td>
                          {!isTheppamPan && <td>{rec.CompletedVerticalLines ?? '-'} / {rec.CompletedHorizontalLines ?? '-'}</td>}
                          <td>{rec.WaterDepth ?? rec.WaterLevelCm ?? '-'} cm</td>
                          <td>{rec.HarvestedSaltMT ?? '-'}</td>
                          <td>{rec.GypsumCollectedMT ?? '-'}</td>
                          <td>
                            <div>{rec.CurrentDegree ?? '-'}°Bé</div>
                            {rec.DensityPhotoUrl && (
                              <button
                                type="button"
                                onClick={() => setPhotoViewer({ title: 'Density Photo Evidence', url: rec.DensityPhotoUrl, lat: rec.DensityPhotoLat ?? selectedPan?.Latitude, lng: rec.DensityPhotoLng ?? selectedPan?.Longitude })}
                                style={{ background: 'none', border: 'none', padding: 0, color: '#2563eb', textDecoration: 'underline', cursor: 'pointer', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 3 }}
                              >
                                <img src={rec.DensityPhotoUrl} alt="Density" style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                                <span>[View Photo &amp; GPS]</span>
                              </button>
                            )}
                          </td>
                          <td>
                            <div>{rec.TemperatureC ?? '-'}°C</div>
                            {rec.TemperaturePhotoUrl && (
                              <button
                                type="button"
                                onClick={() => setPhotoViewer({ title: 'Temperature Photo Evidence', url: rec.TemperaturePhotoUrl, lat: rec.TemperaturePhotoLat ?? selectedPan?.Latitude, lng: rec.TemperaturePhotoLng ?? selectedPan?.Longitude })}
                                style={{ background: 'none', border: 'none', padding: 0, color: '#2563eb', textDecoration: 'underline', cursor: 'pointer', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 3 }}
                              >
                                <img src={rec.TemperaturePhotoUrl} alt="Temp" style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4, border: '1px solid #cbd5e1' }} />
                                <span>[View Photo &amp; GPS]</span>
                              </button>
                            )}
                          </td>
                          <td>
                            {!showValidationColors ? (
                              <span style={{ fontSize: 11, color: '#64748b' }}>Submitted</span>
                            ) : recAlert ? (
                              <>
                                <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: '#fee2e2', color: '#991b1b', border: '1px solid #dc2626' }}>
                                  NOT VALID
                                </span>
                                {rec.InvalidFields && (
                                  <div style={{ fontSize: 10, color: '#b91c1c', fontWeight: 600, marginTop: 3 }}>{rec.InvalidFields}</div>
                                )}
                              </>
                            ) : (
                              <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: '#dcfce7', color: '#166534', border: '1px solid #16a34a' }}>
                                VALID
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Live Back Camera Capture Modal */}
      <Modal isOpen={Boolean(cameraField)} onClose={stopCamera} title="Capture Photo Evidence (Back Camera)" narrow>
        <div className="space-y-3" style={{ textAlign: 'center' }}>
          <video ref={videoRef} autoPlay playsInline style={{ width: '100%', borderRadius: 8, background: '#000' }} />
          <div className="flex-gap" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn-teal" onClick={captureFromCamera}>
              <Camera size={14} /> Capture &amp; Upload
            </button>
            <button type="button" className="btn btn-outline" onClick={stopCamera}>Cancel</button>
          </div>
        </div>
      </Modal>

      {/* Photo + GPS Latitude/Longitude Viewer Modal (MD & Manager) */}
      <Modal isOpen={Boolean(photoViewer)} onClose={() => setPhotoViewer(null)} title={photoViewer?.title || 'Photo Evidence'}>
        {photoViewer && (
          <div className="space-y-3">
            <img src={photoViewer.url} alt={photoViewer.title} style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 8, border: '1px solid #e2e8f0' }} />
            {!isMd && (
            <div style={{ padding: 10, borderRadius: 8, background: '#f0f9ff', border: '1px solid #bae6fd', fontSize: 13 }}>
              <strong>Photo GPS Location:</strong>{' '}
              Latitude: <strong>{photoViewer.lat ?? '—'}</strong> · Longitude: <strong>{photoViewer.lng ?? '—'}</strong>
              {photoViewer.lat != null && photoViewer.lng != null && (
                <div style={{ marginTop: 6 }}>
                  <a href={`https://www.google.com/maps?q=${photoViewer.lat},${photoViewer.lng}`} target="_blank" rel="noreferrer" style={{ color: '#0284c7', textDecoration: 'underline', fontSize: 12 }}>
                    Open Photo Location on Map
                  </a>
                </div>
              )}
            </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => { if (!saving) setDeleteTarget(null); }}
        onConfirm={handleDeletePlot}
        title="Delete Plot & Grid?"
        message={`Remove ${deleteTarget?.LocationCode} — ${deleteTarget?.PlotName} and its Patthy/Theppam grid?`}
        confirmLabel="Delete"
        confirmVariant="btn-danger"
        loading={saving}
      />
    </div>
  );
}
