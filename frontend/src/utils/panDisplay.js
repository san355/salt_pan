export function formatPanLabel(pan) {
  const identifier = pan.LocationCode
    ? `${pan.LocationCode} — ${pan.PlotName || pan.PanName}`
    : `${pan.PanNumber} — ${pan.PanName}`;
  if (pan.PatthyCount === undefined && pan.TheppamCount === undefined) return identifier;
  const theppamCount = pan.TheppamCount ?? '—';
  return `${identifier} (Patthy ${pan.PatthyCount}, Theppam ${theppamCount}${pan.TheppamHasStar ? '*' : ''})`;
}
