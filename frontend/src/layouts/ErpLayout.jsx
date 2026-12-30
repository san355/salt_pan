import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import sbmLogo from '../assets/logo.png';
import sbmLogoDark from '../assets/logo-dark.png';
import {
  Activity, Bell, Bot, Boxes, CalendarClock, CheckSquare, ChevronDown,
  ClipboardList, Droplets, Factory, FileBarChart, Gauge,
  IndianRupee, LayoutDashboard, LogOut, MapPin, Menu, PanelLeftClose,
  PanelLeftOpen, Receipt, Scale, Settings, Settings2, Terminal, Truck, User, Users, Wrench, X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import axiosClient from '../api/axiosClient';
import { formatDateTime } from '../utils/formatters';
import MdAiAssistant from '../components/MdAiAssistant';

/* ── Navigation structure ─────────────────────────────────── */
const NAV_GROUPS = [
  {
    label: 'Main',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
      {
        key: 'master-menu',
        label: 'Master Form',
        icon: Boxes,
        roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'],
        children: [
          { to: '/pan-data', label: 'Areas', icon: MapPin, roles: ['MANAGER', 'MD', 'PA'] },
          { to: '/master?tab=machinery', label: 'Machinery', icon: Wrench, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/master?tab=opening-stock', label: 'Opening Stock', icon: Boxes, roles: ['MANAGER', 'MD', 'PA'] },
          { to: '/master?tab=users', label: 'User Management', icon: Users, roles: ['MD'] },
          { to: '/master?tab=settings', label: 'System Settings', icon: Settings, roles: ['MANAGER', 'MD'] },
          { to: '/user-pan-assignments', label: 'Pan Assignment', icon: Users, roles: ['MANAGER', 'PA', 'MD'] },
          { to: '/labour', label: 'Employees', icon: Users, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/master?tab=customers-suppliers', label: 'Customers & Suppliers', icon: Users, roles: ['MANAGER', 'PA', 'MD'] },
        ],
      },
      { to: '/daily-entries', label: 'Daily Reports', icon: ClipboardList, roles: ['MANAGER', 'PA'] },
      { to: '/approvals', label: 'Approvals', icon: CheckSquare, roles: ['MANAGER', 'MD', 'PA'] },
      { to: '/reports', label: 'Reports', icon: FileBarChart, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
      { to: '/plot-entries', label: 'Alerts & Reminder', icon: Bell, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
      { to: '/calendar', label: 'Reminder Calendar', icon: CalendarClock, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
      { to: '/pan-data', label: 'Daily Pan Reports', icon: MapPin, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
    ],
  },
  {
    label: 'Operations',
    items: [
      {
        key: 'weighing-menu',
        label: 'salt Production ',
        icon: Scale,
        roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'],
        children: [
          { to: '/salt-harvest', label: 'Harvesting Schedule', icon: CalendarClock, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/product-weighing/capture', label: 'product Capture', icon: Terminal, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/product-weighing/history', label: 'product History', icon: ClipboardList, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/product-weighing/reports', label: 'product & Cost Reports', icon: FileBarChart, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/product-weighing/pricing', label: 'Product Rates & GST', icon: Settings2, roles: ['MANAGER', 'MD'] },
        ],
      },
    ],
  },
  {
    label: 'Finance & Stock',
    items: [
      { to: '/sales/history', label: 'Sales History & Invoices', icon: Receipt, roles: ['MANAGER', 'MD', 'PA'] },
      {
        key: 'trade-menu',
        label: 'PO, GRN & Challan',
        icon: Truck,
        roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'],
        children: [
          { to: '/purchase-orders', label: 'Purchase Orders (PO)', icon: ClipboardList, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/grns', label: 'Goods Receipt (GRN)', icon: Boxes, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/delivery-challans', label: 'Delivery Challans', icon: Truck, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
        ],
      },
      {
        key: 'expenses-menu',
        label: 'Expenses',
        icon: IndianRupee,
        roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'],
        children: [
          { to: '/expenses?tab=other', label: 'Other Expenses', icon: Receipt, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/expenses?tab=maintenance', label: 'Machinery Maintenance', icon: Wrench, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/expenses?tab=eb-readings', label: 'EB Readings', icon: Activity, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
          { to: '/expenses?tab=lorry-entry', label: 'Lorry Entry', icon: Truck, roles: ['SUPERVISOR', 'MANAGER', 'MD', 'PA'] },
        ],
      },
    ],
  },
];

const ROUTE_LABELS = {
  '/dashboard': 'Dashboard',
  '/master': 'Master Form — Machinery & Opening Stock',
  '/daily-entries': 'Daily Saltpan Report',
  '/approvals': 'Approvals & Corrections',
  '/water': 'Water Management',
  '/density': 'Brine Monitoring',
  '/gypsum': 'Gypsum Management',

  '/labour': 'Labour & Wages',
  '/machinery': 'Machinery & Maintenance',
  '/product-weighing': 'salt Production — product Capture',
  '/salt-harvest': 'Harvesting Schedule',
  '/product-weighing/capture': 'salt Production — product Capture',
  '/product-weighing/history': 'salt Production — product History',
  '/product-weighing/reports': 'salt Production  — product & Cost Reports',
  '/product-weighing/pricing': 'salt Production  — Product Rates & GST',
  '/inventory': 'Inventory Ledger',
  '/sales': 'Lorry Entry',
  '/sales/bill': 'Lorry Entry',
  '/sales/history': 'Sales History & Invoices',
  '/purchase-orders': 'Purchase Orders (PO)',
  '/grns': 'Goods Receipt Notes (GRN)',
  '/delivery-challans': 'Delivery Challans',
  '/dispatch': 'Dispatch & Customers',
  '/expenses': 'Accounts & Expenses',
  '/reports': 'Reports — Excel & PDF',
  '/plot-entries': 'Alerts & Reminder',
  '/calendar': 'Maintenance & Reminder Calendar',
  '/all-pans': 'All Pans',
  '/pan-data': 'Daily Pan Reports',
  '/production/pan-entry': 'Supervisor Pan Entry',
  '/production/validation-approval': 'Pan Review & Photo Evidence',
  '/user-pan-assignments': 'Supervisor Pan Assignments',
  '/exceptions': 'Operational Exceptions',
  '/md-ai': 'MD AI Assistant (English / தமிழ்)',
  '/profile': 'Profile & Security',
};

/* ── Component ────────────────────────────────────────────── */
export default function ErpLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [openDropdowns, setOpenDropdowns] = useState(() => ({
    'master-menu': location.pathname.startsWith('/master') || location.pathname.startsWith('/user-pan-assignments'),
    'sales-menu': location.pathname.startsWith('/sales'),
    'expenses-menu': location.pathname.startsWith('/expenses'),
    'weighing-menu': location.pathname.startsWith('/product-weighing'),
  }));
  const [notifOpen, setNotifOpen] = useState(false);
  const [todayWorkOpen, setTodayWorkOpen] = useState(false);
  const [todayWorkData, setTodayWorkData] = useState(null);
  const [todayWorkLoading, setTodayWorkLoading] = useState(false);
  const [tomorrowWorkOpen, setTomorrowWorkOpen] = useState(false);
  const [tomorrowWorkData, setTomorrowWorkData] = useState(null);
  const [tomorrowWorkLoading, setTomorrowWorkLoading] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const notifRef = useRef(null);
  const profileRef = useRef(null);
  const aiBoxRef = useRef(null);
  const sidebarRef = useRef(null);

  /* close popovers & sidebar on outside click */
  useEffect(() => {
    const handler = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
      if (aiBoxRef.current && !aiBoxRef.current.contains(e.target)) setAiDrawerOpen(false);
      if (
        !sidebarCollapsed &&
        sidebarRef.current &&
        !sidebarRef.current.contains(e.target) &&
        !e.target.closest?.('.topbar-sidebar-open-btn')
      ) {
        setSidebarCollapsed(true);
      }
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('touchstart', handler);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('touchstart', handler);
    };
  }, [sidebarCollapsed]);

  const isApprovalNotification = (n) => {
    const t = String(n?.NotificationType || '').toUpperCase();
    const m = String(n?.RelatedModule || '').toUpperCase();
    const title = String(n?.Title || '').toUpperCase();
    return t.includes('APPROVAL') || t === 'APPROVED' || t === 'REJECTED' || m === 'APPROVALS' || title.includes('APPROV') || title.includes('REJECT');
  };

  const loadNotifications = async () => {
    try {
      const res = await axiosClient.get('/notifications?limit=50');
      const filtered = (res.data.data || []).filter((n) => !isApprovalNotification(n));
      setNotifications(filtered);
      setUnreadCount(filtered.filter((n) => !n.IsRead).length);
    } catch { /* silent */ }
  };

  useEffect(() => {
    if (!user?.userId) return undefined;
    let active = true;
    const controller = new AbortController();
    const fetchNotifs = () => {
      axiosClient.get('/notifications?limit=12', { signal: controller.signal })
        .then((res) => {
          if (!active) return;
          setNotifications(res.data.data || []);
          setUnreadCount(res.data.unreadCount || 0);
        })
        .catch(() => { /* silent */ });
    };
    fetchNotifs();
    const t = setInterval(fetchNotifs, 30000);
    return () => {
      active = false;
      controller.abort();
      clearInterval(t);
    };
  }, [user?.userId]);

  const markRead = async (id) => { await axiosClient.patch(`/notifications/${id}/read`); loadNotifications(); };
  const markAllRead = async () => { await axiosClient.post('/notifications/read-all'); loadNotifications(); };
  const loadTodayWork = async () => {
    setTodayWorkLoading(true);
    try {
      const res = await axiosClient.get(`/dashboard/today-work?today=${encodeURIComponent(getLocalTodayIso())}`);
      setTodayWorkData(res.data?.data || null);
    } catch { /* ignore */ } finally {
      setTodayWorkLoading(false);
    }
  };

  const getLocalTodayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const loadTomorrowWork = async () => {
    setTomorrowWorkLoading(true);
    try {
      const res = await axiosClient.get(`/dashboard/tomorrow-work?today=${encodeURIComponent(getLocalTodayIso())}`);
      setTomorrowWorkData(res.data?.data || null);
    } catch { /* ignore */ } finally {
      setTomorrowWorkLoading(false);
    }
  };

  useEffect(() => {
    loadTomorrowWork();
  }, [user?.role]);

  const notifBadgeClass = unreadCount < 5
    ? 'badge-alert-light'
    : unreadCount <= 10
      ? 'badge-alert-medium'
      : 'badge-alert-dark';

  const handleLogout = async () => { await logout(); navigate('/login'); };

  const pageTitle = ROUTE_LABELS[location.pathname] || 'Workspace';

  const isCollapsedView = sidebarCollapsed && !sidebarOpen;

  /* user initials for avatar */
  const initials = (user?.fullName || 'U')
    .split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className={`erp-shell${sidebarCollapsed ? ' sidebar-is-collapsed' : ''}`}>

      {/* Backdrop when sidebar is open on mobile OR desktop */}
      <div
        className={`sidebar-backdrop${sidebarOpen || !sidebarCollapsed ? ' open' : ''}`}
        onClick={() => {
          setSidebarOpen(false);
          setSidebarCollapsed(true);
        }}
      />

      {/* ── Sidebar ──────────────────────────────────────────── */}
      <aside ref={sidebarRef} className={`erp-sidebar${sidebarOpen ? ' open' : ''}`}>

        {/* Brand / Modern Navbar Toggle */}
        <div className="sidebar-brand">
          <div
            style={{
              position: 'relative',
              display: 'inline-block',
              flexShrink: 0,
              lineHeight: 0,
            }}
          >
            <img
              src={sbmLogoDark}
              alt="SBM Group of Companies"
              style={{
                height: 46,
                width: 'auto',
                objectFit: 'contain',
                display: 'block',
              }}
            />
            <span
              style={{
                position: 'absolute',
                left: '37.6%',
                width: '61%',
                top: '72%',
                color: '#ffffff',
                fontSize: 6.2,
                fontWeight: 600,
                letterSpacing: '0.015em',
                lineHeight: 1,
                textAlign: 'center',
                whiteSpace: 'nowrap',
                pointerEvents: 'none',
              }}
            >
              Group of Companies
            </span>
          </div>
          <button
            type="button"
            className="sidebar-toggle-btn desktop-only"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed
              ? <PanelLeftOpen size={18} />
              : <PanelLeftClose size={18} />}
          </button>
          {/* Mobile close */}
          <button
            type="button"
            className="mobile-menu-btn"
            style={{ color: '#94a3b8', borderColor: 'rgba(255,255,255,0.15)', flexShrink: 0 }}
            onClick={() => setSidebarOpen(false)}
            aria-label="Close menu"
          >
            <X size={16} />
          </button>
        </div>

        {/* Nav */}
        <nav className="sidebar-nav" aria-label="Primary navigation">
          {NAV_GROUPS.map((group) => {
            const visible = group.items.filter(i => i.roles.includes(user?.role));
            if (!visible.length) return null;
            return (
              <div key={group.label}>
                <div className="sidebar-group-label">{group.label}</div>
                {visible.map((item) => {
                  const Icon = item.icon;
                  if (item.children) {
                    const visibleChildren = item.children.filter((c) => c.roles.includes(user?.role));
                    if (!visibleChildren.length) return null;
                    const isGroupActive = visibleChildren.some((c) => location.pathname === c.to);
                    const isOpen = openDropdowns[item.key] ?? isGroupActive;
                    return (
                      <div key={item.key}>
                        <button
                          type="button"
                          className={`sidebar-link sidebar-link-no-hover${isGroupActive ? ' active' : ''}`}
                          onClick={() => {
                            if (isCollapsedView) {
                              navigate(visibleChildren[0].to);
                              setSidebarOpen(false);
                            } else {
                              setOpenDropdowns((prev) => ({ ...prev, [item.key]: !isOpen }));
                            }
                          }}
                          title={isCollapsedView ? item.label : undefined}
                        >
                          <Icon size={16} />
                          <span>{item.label}</span>
                          {!isCollapsedView && (
                            <ChevronDown size={14} className={`sidebar-chevron${isOpen ? ' is-open' : ''}`} />
                          )}
                        </button>
                        {!isCollapsedView && isOpen && (
                          <div className="sidebar-submenu">
                            {visibleChildren.map((child) => {
                              const ChildIcon = child.icon;
                              return (
                                <NavLink
                                  key={child.to}
                                  to={child.to}
                                  className={() => `sidebar-link sidebar-sublink${(location.pathname + location.search) === child.to ? ' active' : ''}`}
                                  onClick={() => setSidebarOpen(false)}
                                >
                                  <ChildIcon size={14} />
                                  <span>{child.label}</span>
                                </NavLink>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
                      onClick={() => setSidebarOpen(false)}
                      title={sidebarCollapsed ? item.label : undefined}
                    >
                      <Icon size={16} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Sidebar footer — user mini profile */}
        {!isCollapsedView && (
          <div style={{
            padding: '12px 14px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex', alignItems: 'center', gap: 10,
            flexShrink: 0,
          }}>
            <div style={{
              width: 32, height: 32, borderRadius: '50%',
              background: 'var(--brand-red)', color: '#ebe5e5ff',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 12, fontWeight: 700, flexShrink: 0,
            }}>{initials}</div>
            <div style={{ overflow: 'hidden', flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#e2e8f0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {user?.fullName}
              </div>
              <div style={{ fontSize: 10.5, color: '#64748b' }}>{user?.role}</div>
            </div>
          </div>
        )}
      </aside>

      {/* ── Main ─────────────────────────────────────────────── */}
      <div className="erp-main">

        {/* Topbar */}
        <header className="erp-topbar">
          <div className="topbar-left">
            {/* Mobile hamburger */}
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={18} />
            </button>

            {/* Modern three-line navbar button shown when sidebar is collapsed */}
            {sidebarCollapsed && (
              <button
                type="button"
                className="topbar-sidebar-open-btn desktop-only"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="Open navigation menu"
                title="Open navigation menu"
              >
                <Menu size={20} strokeWidth={2.2} />
              </button>
            )}

            {/* Left Logo — cropped transparent, no white box */}
            <img
              src={sbmLogo}
              alt="SBM Group of Companies"
              className="topbar-brand-logo"
            />

            {/* Breadcrumb */}
            <nav className="breadcrumbs" aria-label="Breadcrumb">
              <span>SBM Group</span>
              <span className="bc-sep">/</span>
              <span className="bc-current">{pageTitle}</span>
            </nav>
          </div>

          <div className="topbar-right">

            {/* Quick Weighing Capture & Settings Shortcuts */}
            {user?.role !== 'MD' && (
              <button
                type="button"
                className={`btn btn-sm ${location.pathname.startsWith('/product-weighing/capture') ? 'btn-teal' : 'btn-outline'}`}
                onClick={() => navigate('/product-weighing/capture')}
                title="Open Weighing Capture"
                style={{ gap: 6 }}
              >
                <Scale size={15} />
                <span className="desktop-only">Weighing Capture</span>
              </button>
            )}

            {['MANAGER', 'MD'].includes(user?.role) && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => navigate('/master?tab=settings')}
                title="System Settings"
                aria-label="System Settings"
              >
                <Settings size={17} />
              </button>
            )}

            {/* Today's Work Checklist near Alert Bell */}
            <div className="popover-anchor">
              <button
                type="button"
                className="btn btn-outline btn-sm topbar-work-btn"
                onClick={() => {
                  const next = !todayWorkOpen;
                  setTodayWorkOpen(next);
                  setTomorrowWorkOpen(false);
                  setNotifOpen(false);
                  setProfileOpen(false);
                  if (next) loadTodayWork();
                }}
                title="Today's Work Checklist"
              >
                <ClipboardList size={15} />
                <span className="desktop-only">Today&apos;s Work</span>
                <span className="mobile-only-inline">Today</span>
              </button>

              {todayWorkOpen && (
                <div className="popover-menu popover-menu-wide">
                  <div className="popover-header">
                    <strong style={{ fontSize: 13 }}>Today&apos;s Work ({todayWorkData?.date || 'Today'})</strong>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTodayWorkOpen(false)}>Close</button>
                  </div>
                  <div className="notif-list" style={{ maxHeight: 360, padding: 10 }}>
                    {todayWorkLoading ? (
                      <div className="state-box-sm">Loading today&apos;s work...</div>
                    ) : user?.role === 'SUPERVISOR' ? (
                      (todayWorkData?.items || []).length === 0 ? (
                        <div className="state-box-sm">No assigned pans found.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {(todayWorkData?.items || []).map((it) => (
                            <div key={it.saltpanId} style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, fontSize: 12 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                                <span>{it.area} · {it.plot} · {it.panNumber} ({it.category})</span>
                                <span style={{ color: it.dailyDone ? '#16a34a' : '#dc2626' }}>
                                  {it.dailyDone ? '✓ Done' : '✕ Pending'}
                                </span>
                              </div>
                              <div style={{ color: '#475569', marginTop: 3 }}>
                                {it.category === 'PATTHY' ? `Salt: ${it.saltMT ?? '-'} MT` : `Gypsum: ${it.gypsumMT ?? '-'} MT`}
                                {' · '}Density: {it.density ?? '-'}°Bé · Water: {it.waterLevel ?? '-'}cm
                                {' · '}Lines: {it.linesDone ? '✓' : '✕'} · W×H: {it.intervalDone ? '✓' : '✕'}
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    ) : ['MANAGER', 'PA'].includes(user?.role) ? (
                      (todayWorkData?.items || []).length === 0 ? (
                        <div className="state-box-sm">No supervisor activity today.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {(todayWorkData?.items || []).map((s) => (
                            <div key={s.UserId} style={{ padding: 8, border: '1px solid var(--color-border)', borderRadius: 6, fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
                              <div>
                                <strong>{s.FullName}</strong>
                                <div style={{ color: '#475569' }}>
                                  Entries: {s.EntriesToday ?? 0} · Salt: {s.SaltTodayMT ?? 0} MT · Gypsum: {s.GypsumTodayMT ?? 0} MT
                                </div>
                              </div>
                              <span style={{ fontWeight: 700, color: (s.InvalidToday || 0) > 0 ? '#dc2626' : '#16a34a' }}>
                                {(s.InvalidToday || 0) > 0 ? `${s.InvalidToday} Notice` : 'OK'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, fontSize: 12.5 }}>
                          <div onClick={() => { setTodayWorkOpen(false); navigate('/pan-data'); }} style={{ padding: 8, background: 'var(--color-bg)', borderRadius: 6, cursor: 'pointer' }}>
                            <div className="text-muted">Daily Pan Entries</div>
                            <strong>{todayWorkData?.summary?.DailyPanEntriesToday ?? 0}</strong>
                          </div>
                          <div onClick={() => { setTodayWorkOpen(false); navigate('/plot-entries'); }} style={{ padding: 8, background: 'var(--color-bg)', borderRadius: 6, cursor: 'pointer' }}>
                            <div className="text-muted">Notice Entries</div>
                            <strong style={{ color: (todayWorkData?.summary?.NoticeEntriesToday || 0) > 0 ? '#dc2626' : '#16a34a' }}>
                              {todayWorkData?.summary?.NoticeEntriesToday ?? 0}
                            </strong>
                          </div>
                          <div onClick={() => { setTodayWorkOpen(false); navigate('/salt-harvest'); }} style={{ padding: 8, background: 'var(--color-bg)', borderRadius: 6, cursor: 'pointer' }}>
                            <div className="text-muted">Salt Today</div>
                            <strong>{todayWorkData?.summary?.SaltTodayMT ?? 0} MT</strong>
                          </div>
                          <div onClick={() => { setTodayWorkOpen(false); navigate('/salt-harvest'); }} style={{ padding: 8, background: 'var(--color-bg)', borderRadius: 6, cursor: 'pointer' }}>
                            <div className="text-muted">Gypsum Today</div>
                            <strong>{todayWorkData?.summary?.GypsumTodayMT ?? 0} MT</strong>
                          </div>
                          <div onClick={() => { setTodayWorkOpen(false); navigate('/sales/history'); }} style={{ padding: 8, background: 'var(--color-bg)', borderRadius: 6, cursor: 'pointer' }}>
                            <div className="text-muted">Sales Invoices</div>
                            <strong>{todayWorkData?.summary?.SalesInvoicesToday ?? 0}</strong>
                          </div>
                          <div onClick={() => { setTodayWorkOpen(false); navigate('/approvals'); }} style={{ padding: 8, background: 'var(--color-bg)', borderRadius: 6, cursor: 'pointer' }}>
                            <div className="text-muted">Pending Approvals</div>
                            <strong>{todayWorkData?.summary?.PendingApprovals ?? 0}</strong>
                          </div>
                        </div>

                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: '#0f766e', marginBottom: 4 }}>
                            Salt Harvesting Due Today ({todayWorkData?.saltDueToday?.length || 0})
                          </div>
                          {(todayWorkData?.saltDueToday || []).length === 0 ? (
                            <div style={{ fontSize: 12, color: '#64748b', padding: '6px 8px', background: '#f8fafc', borderRadius: 6 }}>
                              No salt harvesting due today.
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {todayWorkData.saltDueToday.map((item, idx) => (
                                <div
                                  key={`tod-salt-${item.SaltpanId || idx}`}
                                  onClick={() => { setTodayWorkOpen(false); navigate('/salt-harvest'); }}
                                  style={{ padding: '7px 10px', borderRadius: 6, background: '#f0fdfa', border: '1px solid #99f6e4', fontSize: 12, cursor: 'pointer' }}
                                >
                                  <strong>Area: {item.Location || '-'} · Plot: {item.PlotName || '-'} · Pan: {item.PanName || item.PanNumber}</strong>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: '#1d4ed8', marginBottom: 4 }}>
                            Gypsum Harvesting Due Today ({todayWorkData?.gypsumDueToday?.length || 0})
                          </div>
                          {(todayWorkData?.gypsumDueToday || []).length === 0 ? (
                            <div style={{ fontSize: 12, color: '#64748b', padding: '6px 8px', background: '#f8fafc', borderRadius: 6 }}>
                              No gypsum harvesting due today.
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {todayWorkData.gypsumDueToday.map((item, idx) => (
                                <div
                                  key={`tod-gyp-${item.SaltpanId || idx}`}
                                  onClick={() => { setTodayWorkOpen(false); navigate('/salt-harvest'); }}
                                  style={{ padding: '7px 10px', borderRadius: 6, background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: 12, cursor: 'pointer' }}
                                >
                                  <strong>Area: {item.Location || '-'} · Plot: {item.PlotName || '-'} · Pan: {item.PanName || item.PanNumber}</strong>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Tomorrow's Work — Salt & Gypsum Harvesting 1-Day Advance Notice (All Roles) */}
            <div className="popover-anchor">
              <button
                type="button"
                className="btn btn-outline btn-sm topbar-work-btn"
                onClick={() => {
                  const next = !tomorrowWorkOpen;
                  setTomorrowWorkOpen(next);
                  setTodayWorkOpen(false);
                  setNotifOpen(false);
                  setProfileOpen(false);
                  if (next) loadTomorrowWork();
                }}
                title="Tomorrow's Work (Salt & Gypsum Harvesting Due Tomorrow)"
                style={{ position: 'relative' }}
              >
                <CalendarClock size={15} />
                <span className="desktop-only">Tomorrow&apos;s Work</span>
                <span className="mobile-only-inline">Tom.</span>
                {(tomorrowWorkData?.totalDueTomorrow || 0) > 0 && (
                  <span
                    style={{
                      marginLeft: 3,
                      background: '#2563eb',
                      color: '#fff',
                      fontSize: 10,
                      fontWeight: 700,
                      padding: '1px 5px',
                      borderRadius: 999,
                    }}
                  >
                    {tomorrowWorkData.totalDueTomorrow}
                  </span>
                )}
              </button>

              {tomorrowWorkOpen && (
                <div className="popover-menu popover-menu-wide">
                  <div className="popover-header">
                    <strong style={{ fontSize: 13 }}>
                      Tomorrow&apos;s Work ({tomorrowWorkData?.tomorrow || 'Tomorrow'})
                    </strong>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTomorrowWorkOpen(false)}>Close</button>
                  </div>
                  <div className="notif-list" style={{ maxHeight: 380, padding: 10 }}>
                    {tomorrowWorkLoading ? (
                      <div className="notif-empty">Loading tomorrow&apos;s work...</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: '#0f766e', marginBottom: 4 }}>
                            Salt Harvesting Due Tomorrow ({tomorrowWorkData?.saltDueTomorrow?.length || 0})
                          </div>
                          {(tomorrowWorkData?.saltDueTomorrow || []).length === 0 ? (
                            <div style={{ fontSize: 12, color: '#64748b', padding: '6px 8px', background: '#f8fafc', borderRadius: 6 }}>
                              No salt harvesting due tomorrow.
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {tomorrowWorkData.saltDueTomorrow.map((item, idx) => (
                                <div
                                  key={`tom-salt-${item.SaltpanId || idx}-${idx}`}
                                  onClick={() => { setTomorrowWorkOpen(false); navigate('/salt-harvest'); }}
                                  style={{ padding: '8px 10px', borderRadius: 6, background: '#f0fdfa', border: '1px solid #99f6e4', fontSize: 12, cursor: 'pointer' }}
                                >
                                  <div style={{ fontWeight: 700, color: '#0f172a' }}>
                                    Area: {item.Location || '-'} · Plot: {item.PlotName || '-'} · Pan: {item.PanName || item.PanNumber}
                                  </div>
                                  <div style={{ color: '#475569', marginTop: 2 }}>
                                    Pan No: {item.PanNumber} · Due: <strong>{String(item.DueDate || '').slice(0, 10)}</strong> · {item.Source}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: '#1d4ed8', marginBottom: 4 }}>
                            Gypsum Harvesting Due Tomorrow ({tomorrowWorkData?.gypsumDueTomorrow?.length || 0})
                          </div>
                          {(tomorrowWorkData?.gypsumDueTomorrow || []).length === 0 ? (
                            <div style={{ fontSize: 12, color: '#64748b', padding: '6px 8px', background: '#f8fafc', borderRadius: 6 }}>
                              No gypsum harvesting due tomorrow.
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {tomorrowWorkData.gypsumDueTomorrow.map((item, idx) => (
                                <div
                                  key={`tom-gyp-${item.SaltpanId || idx}-${idx}`}
                                  onClick={() => { setTomorrowWorkOpen(false); navigate('/salt-harvest'); }}
                                  style={{ padding: '8px 10px', borderRadius: 6, background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: 12, cursor: 'pointer' }}
                                >
                                  <div style={{ fontWeight: 700, color: '#0f172a' }}>
                                    Area: {item.Location || '-'} · Plot: {item.PlotName || '-'} · Pan: {item.PanName || item.PanNumber}
                                  </div>
                                  <div style={{ color: '#475569', marginTop: 2 }}>
                                    Pan No: {item.PanNumber} · Due: <strong>{String(item.DueDate || '').slice(0, 10)}</strong> · {item.Source}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Notifications */}
            <div className="popover-anchor" ref={notifRef}>
              <button
                type="button"
                className={`icon-btn ${unreadCount > 0 ? notifBadgeClass : ''}`}
                onClick={() => { setNotifOpen(v => !v); setProfileOpen(false); setTodayWorkOpen(false); setTomorrowWorkOpen(false); }}
                aria-label="Notifications"
              >
                <Bell size={17} />
                {unreadCount > 0 && <span className={`badge-count ${notifBadgeClass}`}>{unreadCount}</span>}
              </button>

              {notifOpen && (
                <div className="popover-menu">
                  <div className="popover-header">
                    <strong style={{ fontSize: 13 }}>Notifications {unreadCount > 0 && `(${unreadCount})`}</strong>
                    {unreadCount > 0 && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={markAllRead}>
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="notif-list">
                    {notifications.length === 0 ? (
                      <div className="state-box-sm">No new notifications</div>
                    ) : notifications.map(n => (
                      <div
                        key={n.NotificationId}
                        className={`notif-item${!n.IsRead ? ' unread' : ''}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          if (!n.IsRead) markRead(n.NotificationId);
                          setNotifOpen(false);
                          navigate('/plot-entries');
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{n.Title}</div>
                        {(n.AreaName || n.PlotName || n.PanNumber || n.SupervisorName) && (
                          <div style={{ fontSize: 11.5, color: '#0369a1', fontWeight: 600, marginTop: 2 }}>
                            {[
                              n.AreaName ? `Area: ${n.AreaName}` : '',
                              n.PlotName ? `Plot: ${n.PlotName}` : '',
                              (n.PanName || n.PanNumber) ? `Pan: ${n.PanName || n.PanNumber}` : '',
                              n.SupervisorName ? `Supervisor: ${n.SupervisorName}` : '',
                            ].filter(Boolean).join(' | ')}
                          </div>
                        )}
                        <div className="text-muted" style={{ fontSize: 12, marginTop: 2 }}>{n.Message}</div>
                        <div className="text-muted" style={{ fontSize: 11, marginTop: 3 }}>{formatDateTime(n.CreatedAt)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* User menu */}
            <div className="popover-anchor" ref={profileRef}>
              <button
                type="button"
                className="topbar-user-btn"
                onClick={() => { setProfileOpen(v => !v); setNotifOpen(false); }}
              >
                <div className="topbar-avatar">{initials}</div>
                <span style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user?.fullName}
                </span>
                <span className="status-badge badge-info" style={{ fontSize: 10.5 }}>{user?.role}</span>
                <ChevronDown size={14} />
              </button>

              {profileOpen && (
                <div className="popover-menu narrow">
                  <div className="popover-header" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{user?.fullName}</div>
                    <div className="text-muted" style={{ fontSize: 11.5 }}>{user?.email}</div>
                    <span className="status-badge badge-info" style={{ marginTop: 5 }}>{user?.role}</span>
                  </div>
                  <button type="button" className="menu-action" onClick={() => { setProfileOpen(false); navigate('/profile'); }}>
                    <User size={15} /> Profile & Password
                  </button>
                  <button type="button" className="menu-action text-danger" onClick={handleLogout}>
                    <LogOut size={15} /> Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className="erp-content">
          <Outlet />
        </main>
      </div>

      {user?.role === 'MD' && (
        aiDrawerOpen ? (
          <div ref={aiBoxRef} className="md-ai-corner-box" aria-label="SBM MD AI Assistant">
            <MdAiAssistant compact onClose={() => setAiDrawerOpen(false)} />
          </div>
        ) : (
          <button
            type="button"
            className="md-ai-fab"
            onClick={() => setAiDrawerOpen(true)}
            title="SBM MD AI Assistant (English / தமிழ்)"
            aria-label="Open SBM MD AI Assistant"
          >
            <Bot size={22} />
          </button>
        )
      )}
    </div>
  );
}
