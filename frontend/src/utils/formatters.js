export function formatDate(val) {
  if (!val) return '-';
  const s = typeof val === 'string' ? val : new Date(val).toISOString();
  return s.slice(0, 10);
}

export function formatDateTime(val) {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatNumber(val, decimals = 2) {
  const num = Number(val ?? 0);
  if (Number.isNaN(num)) return '0';
  return num.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatCurrency(val, symbol = '₹') {
  const num = Number(val ?? 0);
  if (Number.isNaN(num)) return `${symbol}0.00`;
  return `${symbol}${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function acresToHectares(acres) {
  const n = Number(acres);
  if (!n || Number.isNaN(n)) return '';
  return (n * 0.404686).toFixed(4);
}

export function hectaresToAcres(hectares) {
  const n = Number(hectares);
  if (!n || Number.isNaN(n)) return '';
  return (n * 2.47105).toFixed(4);
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function monthStartIso() {
  const t = todayIso();
  return `${t.slice(0, 8)}01`;
}
