import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import sbmLogo from '../assets/logo.png';
import {
  Activity, Bell, Bot, Boxes, CheckSquare, ChevronDown,
  ClipboardList, Droplets, Factory, FileBarChart, Gauge,
  IndianRupee, LayoutDashboard, LogOut, MapPin, Menu, PanelLeftClose,
  PanelLeftOpen, Truck, User, Users, Wrench, X,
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
      { to: '/dashboard',     label: 'Dashboard',           icon: LayoutDashboard, roles: ['SUPERVISOR','MANAGER','MD','PA'] },
      { to: '/daily-entries', label: 'Daily Reports',       icon: ClipboardList,   roles: ['MANAGER','MD','PA'] },
      { to: '/approvals',     label: 'Approvals',           icon: CheckSquare,     roles: ['MANAGER'] },
      { to: '/reports',       label: 'Reports',             icon: FileBarChart,    roles: ['SUPERVISOR','MANAGER','MD','PA'] },
      { to: '/plot-entries',  label: 'Alerts & Reminder',   icon: Bell,            roles: ['SUPERVISOR','MANAGER','MD','PA'] },
      { to: '/pan-data',      label: 'Daily Pan Reports',   icon: MapPin,          roles: ['SUPERVISOR','MANAGER','MD','PA'] },
      { to: '/user-pan-assignments', label: 'Pan Assignments', icon: Users, roles: ['MANAGER','MD'] },
      { to: '/exceptions', label: 'Operational Exceptions', icon: Activity, roles: ['MANAGER','MD','PA'] },
      { to: '/users',         label: 'User Management',     icon: Users,           roles: ['MD'] },
    ],
  },
  {
    label: 'Operations',
    items: [
      { to: '/water',           label: 'Water Management',  icon: Droplets,        roles: ['SUPERVISOR','MANAGER','MD'] },
      { to: '/density',         label: 'Brine & Weather',   icon: Gauge,           roles: ['SUPERVISOR','MANAGER','MD'] },
      { to: '/gypsum',          label: 'Gypsum',            icon: Activity,        roles: ['SUPERVISOR','MANAGER','MD'] },
      { to: '/salt-production', label: 'Salt Production',   icon: Factory,         roles: ['SUPERVISOR','MANAGER','MD'] },
      { to: '/labour',          label: 'Labour & Wages',    icon: Users,           roles: ['SUPERVISOR','MANAGER','MD'] },
      { to: '/machinery',       label: 'Machinery',         icon: Wrench,          roles: ['SUPERVISOR','MANAGER','MD'] },
    ],
  },
  {
    label: 'Finance & Stock',
    items: [
      { to: '/inventory', label: 'Inventory',            icon: Boxes,       roles: ['MANAGER','MD'] },
      { to: '/dispatch',  label: 'Dispatch & Customers', icon: Truck,       roles: ['MANAGER','MD'] },
      { to: '/expenses',  label: 'Expenses & Accounts',  icon: IndianRupee, roles: ['MANAGER','MD'] },
    ],
  },
];

const ROUTE_LABELS = {
  '/dashboard':      'Dashboard',
  '/daily-entries':  'Daily Saltpan Report',
  '/approvals':      'Approvals & Corrections',
  '/water':          'Water Management',
  '/density':        'Brine Density & Weather',
  '/gypsum':         'Gypsum Management',
  '/salt-production':'Salt Production',
  '/labour':         'Labour & Wages',
  '/machinery':      'Machinery & Maintenance',
  '/inventory':      'Inventory Ledger',
  '/dispatch':       'Dispatch & Customers',
  '/expenses':       'Accounts & Expenses',
  '/reports':        'Reports — Excel & PDF',
  '/plot-entries':   'Alerts & Reminder',
  '/all-pans':       'All Pans',
  '/pan-data':       'Daily Pan Reports',
  '/production/pan-entry': 'Supervisor Pan Entry',
  '/production/validation-approval': 'Pan Review & Photo Evidence',
  '/user-pan-assignments': 'Supervisor Pan Assignments',
  '/exceptions':     'Operational Exceptions',
  '/users':          'User Management',
  '/md-ai':          'MD AI Assistant (English / தமிழ்)',
  '/profile':        'Profile & Security',
};

/* ── Component ────────────────────────────────────────────── */
export default function ErpLayout() {
  const { user, logout } = useAuth();
  const location  = useLocation();
  const navigate  = useNavigate();

  const [sidebarOpen,      setSidebarOpen]      = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [notifOpen,        setNotifOpen]        = useState(false);
  const [profileOpen,      setProfileOpen]      = useState(false);
  const [aiDrawerOpen,     setAiDrawerOpen]     = useState(false);
  const [notifications,    setNotifications]    = useState([]);
  const [unreadCount,      setUnreadCount]      = useState(0);

  const notifRef   = useRef(null);
  const profileRef = useRef(null);

  /* close popovers on outside click */
  useEffect(() => {
    const handler = (e) => {
      if (notifRef.current   && !notifRef.current.contains(e.target))   setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const loadNotifications = async () => {
    try {
      const res = await axiosClient.get('/notifications?limit=12');
      setNotifications(res.data.data || []);
      setUnreadCount(res.data.unreadCount || 0);
    } catch { /* silent */ }
  };

  useEffect(() => {
    loadNotifications();
    const t = setInterval(loadNotifications, 30000);
    return () => clearInterval(t);
  }, []);

  const markRead    = async (id) => { await axiosClient.patch(`/notifications/${id}/read`);  loadNotifications(); };
  const markAllRead = async ()    => { await axiosClient.post('/notifications/read-all');     loadNotifications(); };
  const handleLogout= async ()    => { await logout(); navigate('/login'); };

  const pageTitle = ROUTE_LABELS[location.pathname] || 'Workspace';

  /* user initials for avatar */
  const initials = (user?.fullName || 'U')
    .split(' ').map(w => w[0]).slice(0,2).join('').toUpperCase();

  return (
    <div className={`erp-shell${sidebarCollapsed ? ' sidebar-is-collapsed' : ''}`}>

      {/* Mobile backdrop */}
      <div
        className={`sidebar-backdrop${sidebarOpen ? ' open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      {/* ── Sidebar ──────────────────────────────────────────── */}
      <aside className={`erp-sidebar${sidebarOpen ? ' open' : ''}`}>

        {/* Brand */}
        <div className="sidebar-brand">
          <div className="sidebar-brand-logo">
            <img src={sbmLogo} alt="SBM Group of Companies" className="sidebar-logo-img" />
            {!sidebarCollapsed && (
              <span className="sidebar-brand-subtitle">Saltpan ERP</span>
            )}
          </div>
          {/* Mobile close */}
          <button
            type="button"
            className="mobile-menu-btn"
            style={{ color:'#94a3b8', borderColor:'rgba(255,255,255,0.15)', flexShrink:0 }}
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
        {!sidebarCollapsed && (
          <div style={{
            padding:'12px 14px',
            borderTop:'1px solid rgba(255,255,255,0.08)',
            display:'flex', alignItems:'center', gap:10,
            flexShrink:0,
          }}>
            <div style={{
              width:32, height:32, borderRadius:'50%',
              background:'var(--brand-red)', color:'#fff',
              display:'flex', alignItems:'center', justifyContent:'center',
              fontSize:12, fontWeight:700, flexShrink:0,
            }}>{initials}</div>
            <div style={{ overflow:'hidden', flex:1, minWidth:0 }}>
              <div style={{ fontSize:12, fontWeight:600, color:'#e2e8f0', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                {user?.fullName}
              </div>
              <div style={{ fontSize:10.5, color:'#64748b' }}>{user?.role}</div>
            </div>
          </div>
        )}
      </aside>

      {/* ── Main ─────────────────────────────────────────────── */}
      <div className="erp-main">

        {/* Topbar */}
        <header className="erp-topbar" style={{ position: 'relative' }}>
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

            {/* Desktop collapse toggle */}
            <button
              type="button"
              className="icon-btn desktop-only"
              onClick={() => setSidebarCollapsed(v => !v)}
              aria-label="Toggle sidebar"
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed
                ? <PanelLeftOpen size={17} />
                : <PanelLeftClose size={17} />}
            </button>

            {/* Breadcrumb */}
            <nav className="breadcrumbs" aria-label="Breadcrumb">
              <span>SBM Group</span>
              <span className="bc-sep">/</span>
              <span className="bc-current">{pageTitle}</span>
            </nav>
          </div>

          <div
            style={{
              position: 'absolute',
              left: '50%',
              transform: 'translateX(-50%)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <img src={sbmLogo} alt="SBM Group" style={{ height: 28, objectFit: 'contain' }} />
            <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.08em', color: '#0f2942', whiteSpace: 'nowrap', lineHeight: 1.1 }}>
              SBM SALTPAN ERP
            </span>
          </div>

          <div className="topbar-right">

            {/* Notifications */}
            <div className="popover-anchor" ref={notifRef}>
              <button
                type="button"
                className="icon-btn"
                onClick={() => { setNotifOpen(v => !v); setProfileOpen(false); }}
                aria-label="Notifications"
              >
                <Bell size={17} />
                {unreadCount > 0 && <span className="badge-count">{unreadCount}</span>}
              </button>

              {notifOpen && (
                <div className="popover-menu">
                  <div className="popover-header">
                    <strong style={{ fontSize:13 }}>Notifications {unreadCount > 0 && `(${unreadCount})`}</strong>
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
                        onClick={() => { if (!n.IsRead) markRead(n.NotificationId); setNotifOpen(false); }}
                      >
                        <div style={{ fontWeight:600, fontSize:13 }}>{n.Title}</div>
                        <div className="text-muted" style={{ fontSize:12, marginTop:2 }}>{n.Message}</div>
                        <div className="text-muted" style={{ fontSize:11, marginTop:3 }}>{formatDateTime(n.CreatedAt)}</div>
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
                <span style={{ maxWidth:140, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {user?.fullName}
                </span>
                <span className="status-badge badge-info" style={{ fontSize:10.5 }}>{user?.role}</span>
                <ChevronDown size={14} />
              </button>

              {profileOpen && (
                <div className="popover-menu narrow">
                  <div className="popover-header" style={{ flexDirection:'column', alignItems:'flex-start' }}>
                    <div style={{ fontWeight:600, fontSize:13 }}>{user?.fullName}</div>
                    <div className="text-muted" style={{ fontSize:11.5 }}>{user?.email}</div>
                    <span className="status-badge badge-info" style={{ marginTop:5 }}>{user?.role}</span>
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
          <div className="md-ai-corner-box" aria-label="SBM MD AI Assistant">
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
