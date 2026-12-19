import { useEffect, useState } from 'react';
import axiosClient from '../api/axiosClient';

const PAN_LABELS_CACHE_KEY = 'sbm_pan_display_labels_v1';

export function readCachedPanLabels() {
  try {
    const raw = sessionStorage.getItem(PAN_LABELS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        patthyLabel: parsed?.patthyLabel || 'Patthy',
        theppamLabel: parsed?.theppamLabel || 'Theppam',
      };
    }
  } catch { /* ignore */ }
  return { patthyLabel: 'Patthy', theppamLabel: 'Theppam' };
}

export function writeCachedPanLabels(patthyLabel, theppamLabel) {
  try {
    sessionStorage.setItem(PAN_LABELS_CACHE_KEY, JSON.stringify({
      patthyLabel: patthyLabel || 'Patthy',
      theppamLabel: theppamLabel || 'Theppam',
    }));
  } catch { /* ignore */ }
}

export function usePanLabels() {
  const [labels, setLabels] = useState(readCachedPanLabels);

  useEffect(() => {
    let active = true;
    axiosClient.get('/settings').then((res) => {
      if (!active) return;
      const list = res.data?.data || [];
      const p = list.find((s) => s.SettingKey === 'PATTHY_DISPLAY_NAME')?.SettingValue?.trim() || 'Patthy';
      const t = list.find((s) => s.SettingKey === 'THEPPAM_DISPLAY_NAME')?.SettingValue?.trim() || 'Theppam';
      writeCachedPanLabels(p, t);
      setLabels({ patthyLabel: p, theppamLabel: t });
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return labels;
}
