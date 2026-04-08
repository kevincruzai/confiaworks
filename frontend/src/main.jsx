import React, { useState, useEffect, useContext, createContext, useCallback, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import {
  BarChart, Bar, LineChart, Line, AreaChart, Area, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend
} from 'recharts';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { initializeApp } from 'firebase/app';
import {
  getAuth, RecaptchaVerifier, signInWithPhoneNumber,
  GoogleAuthProvider, signInWithPopup
} from 'firebase/auth';
import './styles.css';

/* ═══════════════════════════════════════════════════════════
   FIREBASE INIT
   ═══════════════════════════════════════════════════════════ */
const _fbApp = initializeApp({
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
});
const firebaseAuth = getAuth(_fbApp);

/* ═══════════════════════════════════════════════════════════
   CONSTANTS
   ═══════════════════════════════════════════════════════════ */
const API = '/api';
const CAT_COLORS = ['#1a56db','#f97316','#10b981','#8b5cf6','#06b6d4','#f43f5e','#84cc16','#eab308','#ec4899','#6366f1'];
const CAT_ICONS = {
  'Plomería':'water_drop','Electricidad':'bolt','HVAC/Clima':'ac_unit','Carpintería':'handyman',
  'Pintura':'format_paint','Limpieza':'cleaning_services','Jardinería':'yard','Cerrajería':'lock',
  'Mudanzas':'local_shipping','Reparaciones':'build'
};
const STATUS_LABELS = {
  open:'Abierto', assigned:'Asignado', in_progress:'En progreso',
  completed:'Completado', cancelled:'Cancelado', disputed:'En disputa'
};
const PRIORITY_LABELS = { low:'Baja', medium:'Media', high:'Alta', urgent:'Urgente' };

/* ═══════════════════════════════════════════════════════════
   API HELPER
   ═══════════════════════════════════════════════════════════ */
async function apiFetch(path, opts = {}) {
  const token = localStorage.getItem('cw_token');
  const res = await fetch(API + path, {
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
    ...opts,
    ...(opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)
      ? { body: JSON.stringify(opts.body), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } }
      : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Error de red' }));
    throw new Error(err.message || err.error || `HTTP ${res.status}`);
  }
  return res.json();
}
async function apiUpload(path, formData) {
  const token = localStorage.getItem('cw_token');
  const res = await fetch(API + path, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.message || e.error || 'Error al subir archivo'); }
  return res.json();
}

/* ═══════════════════════════════════════════════════════════
   ERROR MESSAGE HELPER — traduce errores de Firebase y red
   a mensajes amigables en español
   ═══════════════════════════════════════════════════════════ */
const FIREBASE_ERRORS = {
  // Auth — demasiados intentos / rate limit
  'auth/too-many-requests':        'Has realizado demasiados intentos. Por favor espera unos minutos e inténtalo de nuevo.',
  'auth/quota-exceeded':           'Límite de mensajes alcanzado. Inténtalo más tarde.',
  // Auth — operación no permitida
  'auth/operation-not-allowed':    'Este método de inicio de sesión no está habilitado en este momento.',
  'auth/unauthorized-domain':      'Este dominio no está autorizado para realizar esta operación.',
  // Credenciales
  'auth/wrong-password':           'Contraseña incorrecta. Verifica e inténtalo de nuevo.',
  'auth/user-not-found':           'No encontramos una cuenta con ese número o correo.',
  'auth/invalid-credential':       'Credenciales inválidas. Verifica tu número y contraseña.',
  'auth/invalid-verification-code':'El código ingresado no es correcto. Revisa tu SMS e inténtalo de nuevo.',
  'auth/code-expired':             'El código ha expirado. Solicita uno nuevo.',
  'auth/session-expired':          'La sesión expiró. Por favor inicia sesión de nuevo.',
  'auth/user-disabled':            'Esta cuenta ha sido desactivada. Contacta soporte.',
  // Google / popup
  'auth/popup-blocked':            'El navegador bloqueó la ventana de Google. Permite ventanas emergentes e inténtalo de nuevo.',
  'auth/popup-closed-by-user':     null, // silencioso — el usuario lo cerró intencionalmente
  'auth/cancelled-popup-request':  null,
  'auth/account-exists-with-different-credential': 'Ya existe una cuenta con ese correo usando otro método. Intenta iniciar sesión diferente.',
  // Red / token
  'auth/network-request-failed':   'Sin conexión a internet. Revisa tu red e inténtalo de nuevo.',
  'auth/internal-error':           'Ocurrió un error interno. Inténtalo más tarde.',
  'auth/invalid-phone-number':     'El número de teléfono ingresado no es válido.',
  'auth/missing-phone-number':     'Ingresa un número de teléfono.',
  'auth/captcha-check-failed':     'Falló la verificación de seguridad. Recarga la página e inténtalo de nuevo.',
};

function friendlyError(err) {
  if (!err) return 'Ocurrió un error inesperado.';
  // Firebase error code on the error object
  if (err.code && FIREBASE_ERRORS[err.code] !== undefined) {
    return FIREBASE_ERRORS[err.code]; // null = silencioso
  }
  // Firebase error embedded in message string: "Firebase: Error (auth/xxx)."
  const fbMatch = String(err.message || '').match(/\(auth\/([^)]+)\)/);
  if (fbMatch) {
    const code = 'auth/' + fbMatch[1];
    if (FIREBASE_ERRORS[code] !== undefined) return FIREBASE_ERRORS[code];
  }
  // Backend / network message (already in Spanish from server.js)
  if (err.message && !err.message.startsWith('Firebase:') && !err.message.startsWith('HTTP ')) {
    return err.message;
  }
  // HTTP status fallbacks
  if (err.message && err.message.startsWith('HTTP 5')) return 'Error en el servidor. Inténtalo más tarde.';
  if (err.message && err.message.startsWith('HTTP 4')) return 'La operación no está permitida.';
  return 'Ocurrió un error inesperado. Inténtalo de nuevo.';
}

/* ═══════════════════════════════════════════════════════════
   CONTEXTS
   ═══════════════════════════════════════════════════════════ */
const AuthCtx = createContext(null);
const ToastCtx = createContext(null);

function useAuth() { return useContext(AuthCtx); }
function useToast() { return useContext(ToastCtx); }

/* ═══════════════════════════════════════════════════════════
   TOAST SYSTEM
   ═══════════════════════════════════════════════════════════ */
function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const add = useCallback((msg, type = 'info') => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t, { id, msg, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 4000);
  }, []);
  const remove = (id) => setToasts(t => t.filter(x => x.id !== id));
  const ICONS = { success: 'check_circle', error: 'error', warning: 'warning', info: 'info' };
  return (
    <ToastCtx.Provider value={{ success: m => add(m,'success'), error: m => add(m,'error'), warn: m => add(m,'warning'), info: m => add(m,'info') }}>
      {children}
      <div className="toast-container">
        {toasts.map(t => (
          <div key={t.id} className={`toast-item toast-${t.type}`}>
            <span className={`mi toast-icon`}>{ICONS[t.type]}</span>
            <span className="toast-msg">{t.msg}</span>
            <button className="toast-close btn-icon" onClick={() => remove(t.id)}><span className="mi">close</span></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ═══════════════════════════════════════════════════════════
   AUTH PROVIDER
   ═══════════════════════════════════════════════════════════ */
function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    const token = localStorage.getItem('cw_token');
    if (!token) { setLoading(false); return; }
    apiFetch('/auth/me').then(d => { setUser(d.user); setLoading(false); })
      .catch(() => { localStorage.removeItem('cw_token'); setLoading(false); });
  }, []);

  const login = async (email, password) => {
    const d = await apiFetch('/auth/login', { method: 'POST', body: { email, password } });
    localStorage.setItem('cw_token', d.token);
    setUser(d.user);
    return d.user;
  };
  const loginWithToken = async (token) => {
    localStorage.setItem('cw_token', token);
    const d = await apiFetch('/auth/me');
    setUser(d.user);
    return d.user;
  };
  const logout = () => {
    localStorage.removeItem('cw_token');
    localStorage.removeItem('cw_admin_token');
    setUser(null);
    navigate('/');
  };
  const refreshUser = async () => {
    const d = await apiFetch('/auth/me');
    setUser(d.user);
  };

  const impersonate = async (userId, userName) => {
    try {
      const d = await apiFetch(`/admin/impersonate/${userId}`, { method: 'POST' });
      // Save current admin token so we can restore it
      localStorage.setItem('cw_admin_token', localStorage.getItem('cw_token'));
      localStorage.setItem('cw_token', d.token);
      setUser({ ...d.user, full_name: d.user.full_name || userName });
      toast.success(`Sesión iniciada como ${d.user.full_name || userName}`);
      navigate(d.user.role === 'client' ? '/new-order' : '/dashboard', { replace: true });
    } catch (err) { toast.error(friendlyError(err)); }
  };

  const stopImpersonating = async () => {
    const adminToken = localStorage.getItem('cw_admin_token');
    if (!adminToken) return;
    localStorage.setItem('cw_token', adminToken);
    localStorage.removeItem('cw_admin_token');
    try {
      const d = await apiFetch('/auth/me');
      setUser(d.user);
    } catch { setUser(null); }
    navigate('/admin/users', { replace: true });
  };

  const isImpersonating = !!localStorage.getItem('cw_admin_token');

  if (loading) return <div className="loading-page"><div className="spinner"></div></div>;
  return <AuthCtx.Provider value={{ user, login, loginWithToken, logout, refreshUser, impersonate, stopImpersonating, isImpersonating }}>{children}</AuthCtx.Provider>;
}

/* ═══════════════════════════════════════════════════════════
   SMALL SHARED COMPONENTS
   ═══════════════════════════════════════════════════════════ */
function Avatar({ user, size = '' }) {
  const initials = user ? (user.full_name || user.email || '?').charAt(0).toUpperCase() : '?';
  return (
    <div className={`avatar ${size === 'lg' ? 'avatar-lg' : size === 'xl' ? 'avatar-xl' : ''}`}>
      {user?.avatar_url
        ? <img src={user.avatar_url} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} />
        : initials}
    </div>
  );
}

function Stars({ value = 0, max = 5, interactive = false, onChange }) {
  const [hover, setHover] = useState(0);
  return (
    <div className={interactive ? 'rating-input' : 'stars'}>
      {Array.from({ length: max }, (_, i) => i + 1).map(n => (
        <span key={n}
          className={interactive ? `rating-star ${(hover || value) >= n ? 'filled' : ''}` : `mi ${value >= n ? 'star-filled' : 'star-empty'}`}
          style={interactive ? { fontSize: 28, cursor: 'pointer' } : {}}
          onMouseEnter={interactive ? () => setHover(n) : undefined}
          onMouseLeave={interactive ? () => setHover(0) : undefined}
          onClick={interactive && onChange ? () => onChange(n) : undefined}
        >{interactive ? '★' : 'star'}</span>
      ))}
    </div>
  );
}

function StatusBadge({ status }) {
  return <span className={`badge status-${status}`}>{STATUS_LABELS[status] || status}</span>;
}

function EmptyState({ icon = 'inbox', title, desc, action }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><span className="mi">{icon}</span></div>
      <div className="empty-title">{title}</div>
      {desc && <div className="empty-desc">{desc}</div>}
      {action}
    </div>
  );
}

function Modal({ open, onClose, title, children, footer }) {
  useEffect(() => {
    const fn = (e) => { if (e.key === 'Escape') onClose(); };
    if (open) document.addEventListener('keydown', fn);
    return () => document.removeEventListener('keydown', fn);
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal">
        <div className="modal-header">
          <h3 className="modal-title">{title}</h3>
          <button className="btn modal-close" onClick={onClose}><span className="mi">close</span></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

function Spinner() { return <div className="spinner"></div>; }

function MembershipBadge({ level }) {
  const cls = { bronce: 'mb-bronce', plata: 'mb-plata', oro: 'mb-oro' };
  const icons = { bronce: '🥉', plata: '🥈', oro: '🥇' };
  if (!level || level === 'gratuita') return null;
  return <span className={`membership-badge ${cls[level] || ''}`}>{icons[level]} {level?.charAt(0).toUpperCase() + level?.slice(1)}</span>;
}

function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('es-SV', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtMoney(n) { return `$${Number(n || 0).toFixed(2)}`; }
function timeAgo(d) {
  if (!d) return '';
  const diff = Date.now() - new Date(d);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'ahora';
  if (mins < 60) return `hace ${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `hace ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `hace ${days}d`;
}


/* ═══════════════════════════════════════════════════════════
   LANDING PAGE
   ═══════════════════════════════════════════════════════════ */
function LandingPage({ onView }) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('tab-1');
  const [categories, setCategories] = useState([]);
  const [techs, setTechs] = useState([]);

  useEffect(() => {
    apiFetch('/catalog/categories').then(d => setCategories(d.data || [])).catch(() => {});
    apiFetch('/catalog/technicians').then(d => setTechs((d.data || []).slice(0, 4))).catch(() => {});
  }, []);

  // Initialize jQuery plugins after React mounts
  useEffect(() => {
    const init = () => {
      if (!window.jQuery) { setTimeout(init, 200); return; }
      const $ = window.jQuery;
      // Preloader
      setTimeout(() => {
        $('.loader-wrap').fadeOut(400);
        $('body').removeClass('loader_active');
      }, 1500);
      // WOW animations
      if (window.WOW) new window.WOW({ mobile: false }).init();
      // Owl carousel - clients
      if ($.fn.owlCarousel) {
        $('.clients-carousel').owlCarousel({ loop: true, margin: 30, nav: false, dots: false, autoplay: true, autoplayTimeout: 2000, responsive: { 0:{items:2}, 480:{items:3}, 768:{items:4}, 1024:{items:5} } });
        $('.team-carousel').owlCarousel({ loop: true, margin: 30, nav: false, dots: false, autoplay: true, autoplayTimeout: 2500, responsive: { 0:{items:1}, 600:{items:2}, 900:{items:3}, 1200:{items:4} } });
      }
      // Odometer
      if (window.Odometer) {
        $('.odometer').each(function() {
          const el = $(this);
          const target = el.data('count');
          if (el.hasClass('odometer-has-ribbon') || true) {
            const od = new window.Odometer({ el: this, value: 0 });
            od.update(target);
          }
        });
      }
      // Nice select
      if ($.fn.niceSelect) $('select').niceSelect();
      // Scroll top
      $(window).on('scroll', function() {
        if ($(this).scrollTop() > 300) $('.scroll-to-top').addClass('open');
        else $('.scroll-to-top').removeClass('open');
      });
      $('.scroll-to-top').on('click', function() { $('html,body').animate({ scrollTop: 0 }, 500); });
      // Sticky header
      $(window).on('scroll', function() {
        if ($(this).scrollTop() > 100) $('.main-header').addClass('fixed-header');
        else $('.main-header').removeClass('fixed-header');
      });
      // Process tabs
      $('.tab-buttons .tab-btn').on('click', function() {
        const tabId = $(this).attr('data-tab');
        $('.tab-buttons .tab-btn').removeClass('active-btn');
        $(this).addClass('active-btn');
        $('.tabs-content .tab').removeClass('active-tab');
        $(tabId).addClass('active-tab');
      });
      // Fancybox
      if ($.fn.fancybox) $('.lightbox-image').fancybox({ helpers: { media: {} } });
      // Appear + odometer on scroll
      if ($.fn.appear) {
        $('.odometer').appear(function() {
          const el = $(this);
          const target = el.data('count');
          el.html(target);
        });
      }
      // Lenis smooth scroll
      if (window.Lenis) {
        const lenis = new window.Lenis({ duration: 1.2, easing: t => Math.min(1, 1.001 - Math.pow(2, -10 * t)) });
        function raf(time) { lenis.raf(time); requestAnimationFrame(raf); }
        requestAnimationFrame(raf);
      }
    };
    const timer = setTimeout(init, 300);
    return () => clearTimeout(timer);
  }, []);

  // Sync mobile menu state with the template's body class
  useEffect(() => {
    document.body.classList.toggle('mobile-menu-visible', mobileMenuOpen);
    return () => document.body.classList.remove('mobile-menu-visible');
  }, [mobileMenuOpen]);

  const toggleDark = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    document.querySelector('.boxed_wrapper')?.classList.toggle('dark-mode', next);
  };

  const CAT_ICONS_FLAT = {
    'Plomería': 'icon-9', 'Electricidad': 'icon-10', 'HVAC/Clima': 'icon-11',
    'Carpintería': 'icon-12', 'Pintura': 'icon-13', 'Limpieza': 'icon-14',
    'Jardinería': 'icon-15', 'Cerrajería': 'icon-16', 'Mecánica': 'icon-11', 'Mudanzas': 'icon-12'
  };

  const defaultCategories = [
    { name:'Plomería', count:'1,240' }, { name:'Electricidad', count:'985' },
    { name:'Mecánica', count:'763' }, { name:'Pintura', count:'892' },
    { name:'Carpintería', count:'614' }, { name:'Albañilería', count:'731' },
    { name:'Jardinería', count:'520' }, { name:'Limpieza', count:'1,038' },
  ];

  const displayCats = categories.length
    ? categories.map((c, i) => ({ name: c.name, count: c.service_count || defaultCategories[i % defaultCategories.length]?.count || '0+' }))
    : defaultCategories;

  return (
    <div className={`boxed_wrapper ltr${dark ? ' dark-mode' : ''}`}>

      {/* ── Preloader ─────────────────────────────────────────── */}
      <div className="loader-wrap">
        <div className="preloader">
          <div className="preloader-close" onClick={() => window.jQuery?.('.loader-wrap').fadeOut(300)}><i className="icon-27"></i></div>
          <div id="handle-preloader" className="handle-preloader">
            <div className="animation-preloader">
              <div className="spinner"></div>
              <div className="txt-loading">
                {'ConfiaWork'.split('').map((ch, i) => (
                  <span key={i} data-text-preloader={ch} className="letters-loading">{ch}</span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Search Popup ──────────────────────────────────────── */}
      <div id="search-popup" className={`search-popup${searchOpen ? ' popup-visible' : ''}`}>
        <div className="popup-inner">
          <div className="upper-box">
            <figure className="logo-box"><a href="#" onClick={e => { e.preventDefault(); setSearchOpen(false); }}><img src="/assets/images/logo.png" alt="ConfiaWork" /></a></figure>
            <div className="close-search" onClick={() => setSearchOpen(false)}><span className="icon-27"></span></div>
          </div>
          <div className="overlay-layer" onClick={() => setSearchOpen(false)}></div>
          <div className="auto-container">
            <div className="search-form">
              <form onSubmit={async e => {
                e.preventDefault();
                if (!searchQuery.trim()) return;
                setSearchLoading(true);
                setSearchResults(null);
                try {
                  const r = await fetch('/api/search/smart', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query: searchQuery }),
                  });
                  const d = await r.json();
                  if (d.success) setSearchResults(d);
                  else setSearchResults({ services: [], tip: 'No encontramos resultados.', suggestions: [] });
                } catch { setSearchResults({ services: [], tip: 'Error al buscar. Intenta de nuevo.', suggestions: [] }); }
                finally { setSearchLoading(false); }
              }}>
                <div className="form-group">
                  <fieldset>
                    <input
                      type="search"
                      className="form-control"
                      placeholder="¿Qué servicio necesitas hoy? (ej: instalar split, reparar fuga...)"
                      value={searchQuery}
                      onChange={e => { setSearchQuery(e.target.value); setSearchResults(null); }}
                      required
                    />
                    <button type="submit">{searchLoading ? <i className="icon-27" style={{animation:'spin .8s linear infinite'}} /> : <i className="icon-1"></i>}</button>
                  </fieldset>
                </div>
              </form>
              {searchResults && (
                <div style={{ marginTop: 16, background: 'rgba(255,255,255,.97)', borderRadius: 12, padding: '16px 20px', boxShadow: '0 4px 24px rgba(0,0,0,.12)' }}>
                  {searchResults.tip && (
                    <div style={{ fontSize: '.9rem', color: '#1565C0', marginBottom: 10, fontWeight: 500 }}>
                      💡 {searchResults.tip}
                    </div>
                  )}
                  {searchResults.services?.length > 0 ? (
                    <div>
                      <div style={{ fontSize: '.8rem', fontWeight: 600, color: '#888', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '.05em' }}>Servicios encontrados</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {searchResults.services.map((s, i) => (
                          <button key={i}
                            style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#f0f4ff', border: 'none', borderRadius: 10, padding: '10px 14px', cursor: 'pointer', textAlign: 'left' }}
                            onClick={() => { setSearchOpen(false); onView('register'); }}>
                            <span style={{ fontSize: 20 }}>🔧</span>
                            <div>
                              <div style={{ fontWeight: 600, fontSize: '.9rem', color: '#1a237e' }}>{s.name}</div>
                              <div style={{ fontSize: '.78rem', color: '#888' }}>{s.category}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                      <button
                        style={{ marginTop: 12, width: '100%', background: '#1565C0', color: '#fff', border: 'none', borderRadius: 10, padding: '10px', fontWeight: 600, cursor: 'pointer', fontSize: '.9rem' }}
                        onClick={() => { setSearchOpen(false); onView('register'); }}>
                        Ver todos los técnicos →
                      </button>
                    </div>
                  ) : (
                    <div style={{ textAlign: 'center', padding: '8px 0', color: '#888', fontSize: '.9rem' }}>
                      No encontramos una coincidencia exacta. ¡Regístrate y publica tu solicitud!
                      <br />
                      <button style={{ marginTop: 10, background: '#1565C0', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 20px', cursor: 'pointer', fontWeight: 600 }} onClick={() => { setSearchOpen(false); onView('register'); }}>Publicar solicitud</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Main Header ───────────────────────────────────────── */}
      <header className="main-header header-style-one">
        <div className="header-lower">
          <div className="auto-container">
            <div className="outer-box">
              <figure className="logo-box pl_15">
                <a href="#" onClick={e => e.preventDefault()}>
                  <img src="/assets/images/logo.png" alt="ConfiaWork" />
                </a>
              </figure>
              <div className="menu-area">
                <div className="mobile-nav-toggler" onClick={() => setMobileMenuOpen(true)}>
                  <i className="icon-bar"></i><i className="icon-bar"></i><i className="icon-bar"></i>
                </div>
                <nav className="main-menu navbar-expand-md navbar-light clearfix">
                  <div className="collapse navbar-collapse show clearfix">
                    <ul className="navigation clearfix">
                      <li className="current"><a href="#" onClick={e => e.preventDefault()}>Inicio</a></li>
                      <li><a href="#about-section" onClick={e => { e.preventDefault(); document.getElementById('about-section')?.scrollIntoView({ behavior:'smooth' }); }}>Quiénes Somos</a></li>
                      <li className="dropdown"><a href="#">Servicios</a>
                        <ul>
                          {displayCats.slice(0, 6).map((c, i) => (
                            <li key={i}><a href="#" onClick={e => { e.preventDefault(); onView('register'); }}>{c.name}</a></li>
                          ))}
                        </ul>
                      </li>
                      <li><a href="#process-section" onClick={e => { e.preventDefault(); document.getElementById('process-section')?.scrollIntoView({ behavior:'smooth' }); }}>¿Cómo Funciona?</a></li>
                      <li><a href="#contact-section" onClick={e => { e.preventDefault(); document.getElementById('contact-section')?.scrollIntoView({ behavior:'smooth' }); }}>Contacto</a></li>
                    </ul>
                  </div>
                </nav>
              </div>
              <div className="menu-right-content">
                <div className="search-btn mr_20">
                  <button className="search-toggler" onClick={() => setSearchOpen(true)}><i className="icon-1"></i></button>
                </div>
                <button className="btn-icon" onClick={toggleDark} title="Cambiar tema" style={{background:'transparent',border:'none',cursor:'pointer',marginRight:12,fontSize:20,color:'inherit'}}>
                  <i className={`fas ${dark ? 'fa-sun' : 'fa-moon'}`}></i>
                </button>
                <div className="link-box mr_20"><a href="#" onClick={e => { e.preventDefault(); onView('login'); }}>Iniciar Sesión</a></div>
                <div className="btn-box"><a href="#" onClick={e => { e.preventDefault(); onView('register'); }} className="theme-btn btn-one">Comenzar Ahora</a></div>
              </div>
            </div>
          </div>
        </div>
        {/* Sticky Header */}
        <div className="sticky-header">
          <div className="auto-container">
            <div className="outer-box">
              <figure className="logo-box pl_15"><a href="#"><img src="/assets/images/logo.png" alt="ConfiaWork" /></a></figure>
              <div className="menu-area">
                <nav className="main-menu clearfix"></nav>
              </div>
              <div className="menu-right-content">
                <div className="search-btn mr_20"><button className="search-toggler" onClick={() => setSearchOpen(true)}><i className="icon-1"></i></button></div>
                <div className="link-box mr_20"><a href="#" onClick={e => { e.preventDefault(); onView('login'); }}>Iniciar Sesión</a></div>
                <div className="btn-box"><a href="#" onClick={e => { e.preventDefault(); onView('register'); }} className="theme-btn btn-one">Comenzar Ahora</a></div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── Mobile Menu ───────────────────────────────────────── */}
      <div className="mobile-menu">
        <div className="menu-backdrop" onClick={() => setMobileMenuOpen(false)}></div>
        <div className="close-btn" onClick={() => setMobileMenuOpen(false)}><i className="fas fa-times"></i></div>
        <nav className="menu-box">
          <div className="nav-logo"><a href="#" onClick={e => e.preventDefault()} style={{textDecoration:'none'}}>
            <div className="land-logo" style={{justifyContent:'flex-start',paddingLeft:4}}>
              <div className="land-logo-icon" style={{width:36,height:36}}><span className="mi" style={{fontSize:20}}>handshake</span></div>
              <div className="land-logo-text" style={{fontSize:'1.5rem',color:'#fff'}}>Confia<span>Work</span></div>
            </div>
          </a></div>
          <div className="menu-outer">
            <ul className="navigation clearfix">
              <li><a href="#" onClick={e => { e.preventDefault(); setMobileMenuOpen(false); }}>Inicio</a></li>
              <li><a href="#" onClick={e => { e.preventDefault(); setMobileMenuOpen(false); document.getElementById('about-section')?.scrollIntoView({ behavior:'smooth' }); }}>Quiénes Somos</a></li>
              <li><a href="#" onClick={e => { e.preventDefault(); setMobileMenuOpen(false); document.getElementById('process-section')?.scrollIntoView({ behavior:'smooth' }); }}>¿Cómo Funciona?</a></li>
              <li><a href="#" onClick={e => { e.preventDefault(); setMobileMenuOpen(false); onView('login'); }}>Iniciar Sesión</a></li>
              <li><a href="#" onClick={e => { e.preventDefault(); setMobileMenuOpen(false); onView('register'); }}>Registrarse</a></li>
            </ul>
          </div>
          <div className="contact-info">
            <h4>Contacto</h4>
            <ul>
              <li>El Salvador, Centroamérica</li>
              <li><a href="mailto:info@confiaworks.com">info@confiaworks.com</a></li>
            </ul>
          </div>
          <div className="social-links">
            <ul className="clearfix">
              <li><a href="#"><span className="fab fa-facebook-square"></span></a></li>
              <li><a href="#"><span className="fab fa-instagram"></span></a></li>
              <li><a href="#"><span className="fab fa-twitter"></span></a></li>
              <li><a href="#"><span className="fab fa-youtube"></span></a></li>
            </ul>
          </div>
        </nav>
      </div>

      {/* ── Banner / Hero ─────────────────────────────────────── */}
      <section className="banner-section p_relative centred">
        <div className="pattern-layer" style={{ backgroundImage: 'url(/assets/images/shape/shape-1.png)' }}></div>
        <div className="author-box">
          <div className="author author-1"><img src="/assets/images/resource/author-1.png" alt="" /><span>Mecánico</span></div>
          <div className="author author-2"><img src="/assets/images/resource/author-2.png" alt="" /><span>Pintor</span></div>
          <div className="author author-3"><img src="/assets/images/resource/author-3.png" alt="" /><span>Asistente</span></div>
          <div className="author author-4"><img src="/assets/images/resource/author-4.png" alt="" /><span>Carpintero</span></div>
          <div className="author author-5"><img src="/assets/images/resource/author-5.png" alt="" /><span>Plomero</span></div>
          <div className="author author-6"><img src="/assets/images/resource/author-6.png" alt="" /><span>Enfermera</span></div>
        </div>
        <div className="auto-container">
          <div className="content-box">
            <h2>Encuentra el Profesional de Oficio que Necesitas Hoy</h2>
            <p>Encuentra la ayuda que necesitas para cualquier tarea. ConfiaWork conecta a quienes buscan un servicio con personas capacitadas en diversos oficios: desde carpintería y plomería hasta electricidad, pintura y mucho más. Todo a un clic, sin complicaciones. Trabajadores verificados por la comunidad. Conecta con prestadores de servicios en tu zona de manera directa.</p>
            <div className="btn-box">
              <a href="#" onClick={e => { e.preventDefault(); onView('register', 'client'); }} className="theme-btn btn-one mr_20"><span>Para Clientes</span></a>
              <a href="#" onClick={e => { e.preventDefault(); onView('register', 'technician'); }} className="theme-btn banner-btn">Para prestar un servicio</a>
            </div>
          </div>
        </div>
      </section>

      {/* ── Clients / Partners ────────────────────────────────── */}
      <section className="clients-section">
        <div className="auto-container">
          <div className="inner-container">
            {[1,2,3,4,5].map(n => (
              <div key={n} className="clients-box">
                <figure className="clients-logo"><a href="#"><img src={`/assets/images/clients/clients-${n}.png`} alt="" /></a></figure>
                <figure className="overlay-logo"><a href="#"><img src={`/assets/images/clients/clients-${n}.png`} alt="" /></a></figure>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── About ─────────────────────────────────────────────── */}
      <section className="about-section pt_120 pb_120" id="about-section">
        <div className="auto-container">
          <div className="row align-items-center">
            <div className="col-lg-6 col-md-12 col-sm-12 video-column">
              <div className="video_block_one">
                <div className="video-box p_relative pt_40 pb_40 pl_30 centred">
                  <div className="image-layer">
                    <figure className="image-1"><img src="/assets/images/resource/video-3.jpg" alt="" /></figure>
                    <figure className="image-2"><img src="/assets/images/resource/video-2.jpg" alt="" /></figure>
                  </div>
                  <div className="video-inner" style={{ backgroundImage: 'url(/assets/images/resource/video-1.jpg)' }}>
                  </div>
                </div>
              </div>
            </div>
            <div className="col-lg-6 col-md-12 col-sm-12 content-column">
              <div className="content_block_one">
                <div className="content-box ml_80">
                  <div className="sec-title pb_20 sec-title-animation animation-style2">
                    <span className="sub-title mb_10 title-animation">Quiénes somos</span>
                    <h2 className="title-animation">La Plataforma Líder para <span>Oficios y Servicios</span></h2>
                  </div>
                  <div className="text-box">
                    <p>Encuentra la ayuda que necesitas para cualquier tarea. ConfiaWork conecta a quienes buscan un servicio con personas capacitadas en diversos oficios: desde carpintería y plomería hasta electricidad, pintura y mucho más. Todo a un clic, sin complicaciones. Trabajadores verificados por la comunidad. Conecta con prestadores de servicios en tu zona de manera directa.</p>
                    <ul className="list-style-one clearfix">
                      <li>Profesionales verificados y con reseñas reales</li>
                      <li>Contrata o encuentra trabajo en cualquier ciudad</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Funfacts / Counters ───────────────────────────────── */}
      <section className="funfact-section centred pb_90">
        <div className="auto-container">
          <div className="row clearfix">
            {[
              { count: 12, sym: 'k', label: 'Profesionales Registrados' },
              { count: 95, sym: '%', label: 'Tasa de Satisfacción' },
              { count: 12, sym: 'k+', label: 'Servicios Completados' },
              { count: 825, sym: '+', label: 'Clientes Satisfechos' },
            ].map((f, i) => (
              <div key={i} className="col-lg-3 col-md-6 col-sm-12 funfact-block">
                <div className="funfact-block-one">
                  <div className="inner-box">
                    <div className="count-outer">
                      <span className="odometer" data-count={f.count}>00</span><span className="symble">{f.sym}</span>
                    </div>
                    <p>{f.label}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Slide Text Marquee ────────────────────────────────── */}
      <div className="slide-text">
        <div className="text-inner">
          <ul className="text-list">
            {Array(10).fill(['Plomería','Electricidad','Mecánica','Pintura','Carpintería']).flat().map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* ── Choose Us ─────────────────────────────────────────── */}
      <section className="chooseus-section pt_200 pb_90">
        <div className="pattern-layer" style={{ backgroundImage: 'url(/assets/images/shape/shape-2.png)' }}></div>
        <div className="auto-container">
          <div className="sec-title centred pb_60 sec-title-animation animation-style2">
            <span className="sub-title mb_10 title-animation">¿Por qué nosotros?</span>
            <h2 className="title-animation">¿Por qué elegir ConfiaWork?</h2>
          </div>
          <div className="inner-container">
            <div className="row clearfix">
              {[
                { icon:'icon-4', title:'Profesionales Verificados', desc:'Cada profesional pasa por un proceso de verificación de identidad y revisión de reseñas reales de clientes anteriores.' },
                { icon:'icon-5', title:'Contratación Segura', desc:'Pagos protegidos, contratos claros y soporte disponible en todo momento para garantizar una experiencia sin riesgos.' },
                { icon:'icon-6', title:'Rápido y Sencillo', desc:'Publica tu necesidad o crea tu perfil en minutos y empieza a recibir propuestas de profesionales calificados de inmediato.' },
              ].map((c, i) => (
                <div key={i} className="col-lg-4 col-md-6 col-sm-12 chooseus-block">
                  <div className="chooseus-block-one">
                    <div className="inner-box">
                      <div className="icon-box"><i className={c.icon}></i></div>
                      <h3><a href="#" onClick={e => e.preventDefault()}>{c.title}</a></h3>
                      <p>{c.desc}</p>
                      <div className="link"><a href="#" onClick={e => { e.preventDefault(); onView('register'); }}>Saber más<i className="icon-7"></i></a></div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── Category (Para Profesionales / Para Clientes) ─────── */}
      <section className="category-section centred pt_120 pb_70">
        <div className="bg-box">
          <div className="bg-layer parallax-bg" data-parallax='{"y": 100}' style={{ backgroundImage: 'url(/assets/images/background/category-bg.jpg)' }}></div>
        </div>
        <div className="auto-container">
          <div className="sec-title light pb_60 sec-title-animation animation-style2">
            <span className="sub-title mb_10 title-animation">¿Qué necesitas?</span>
            <h2 className="title-animation">Encuentra un trabajo o Contrata un Servicio</h2>
          </div>
          <div className="row clearfix">
            <div className="col-lg-6 col-md-6 col-sm-12 category-block">
              <div className="category-block-one">
                <div className="inner-box">
                  <h2>Para prestar un servicio</h2>
                  <p>Crea tu perfil, muestra tus habilidades y conecta con clientes que necesitan tu oficio hoy mismo.</p>
                  <a href="#" onClick={e => { e.preventDefault(); onView('register', 'technician'); }} className="theme-btn btn-one">Para prestar un servicio</a>
                  <figure className="image-box image-hov-one"><img src="/assets/images/resource/category-1.jpg" alt="" /></figure>
                </div>
              </div>
            </div>
            <div className="col-lg-6 col-md-6 col-sm-12 category-block">
              <div className="category-block-one">
                <div className="inner-box">
                  <h2>Para Clientes</h2>
                  <p>Publica lo que necesitas y recibe propuestas de profesionales verificados cerca de ti en minutos.</p>
                  <a href="#" onClick={e => { e.preventDefault(); onView('register', 'client'); }} className="theme-btn btn-one">Para Clientes</a>
                  <figure className="image-box image-hov-two"><img src="/assets/images/resource/category-2.jpg" alt="" /></figure>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Industries / Categorías ───────────────────────────── */}
      <section className="industries-section pt_20 pb_120">
        <div className="auto-container">
          <div className="sec-title centred pb_60 sec-title-animation animation-style2">
            <span className="sub-title mb_10 title-animation">Categorías</span>
            <h2 className="title-animation">Oficios Disponibles</h2>
          </div>
          <div className="inner-container clearfix">
            {displayCats.map((c, i) => (
              <div key={i} className="industries-block-one" onClick={() => onView('register')} style={{ cursor:'pointer' }}>
                <div className="inner-box">
                  <div className="icon-box"><i className={`icon-${9 + i}`}></i></div>
                  <h3><a href="#" onClick={e => e.preventDefault()}>{c.name}</a></h3>
                  <p>{c.count} Profesionales</p>
                </div>
              </div>
            ))}
          </div>
          <div className="btn-box centred mt_60">
            <a href="#" onClick={e => { e.preventDefault(); onView('register'); }} className="theme-btn btn-one">Ver Todas las Categorías</a>
          </div>
        </div>
      </section>

      {/* ── Process / How It Works ────────────────────────────── */}
      <section className="process-section pt_120 pb_90" id="process-section">
        <div className="pattern-layer" style={{ backgroundImage: 'url(/assets/images/shape/shape-3.png)' }}></div>
        <div className="auto-container">
          <div className="sec-title light centred pb_60 sec-title-animation animation-style2">
            <span className="sub-title mb_10 title-animation">¿Cómo funciona?</span>
            <h2 className="title-animation">Así de Fácil</h2>
          </div>
          <div className="tabs-box">
            <ul className="tab-btns tab-buttons">
              <li className={`tab-btn${activeTab === 'tab-1' ? ' active-btn' : ''}`} onClick={() => setActiveTab('tab-1')}><i className="far fa-user"></i>Soy Profesional</li>
              <li className={`tab-btn${activeTab === 'tab-2' ? ' active-btn' : ''}`} onClick={() => setActiveTab('tab-2')}><i className="far fa-briefcase"></i>Necesito un Servicio</li>
            </ul>
            <div className="tabs-content">
              {/* Tab 1 - Profesionales */}
              <div className={`tab${activeTab === 'tab-1' ? ' active-tab' : ''}`}>
                <div className="row clearfix">
                  {[
                    { n:'1', title:'Crea tu perfil gratis', desc:'Regístrate, sube tu experiencia, fotos de trabajos anteriores y define tus tarifas en minutos.' },
                    { n:'2', title:'Recibe solicitudes', desc:'Los clientes cercanos que necesiten tu oficio podrán encontrarte y enviarte solicitudes de trabajo.' },
                    { n:'3', title:'Trabaja y cobra', desc:'Acepta el trabajo, completa el servicio y recibe tu pago de forma segura directamente en tu cuenta.' },
                  ].map(s => (
                    <div key={s.n} className="col-lg-4 col-md-6 col-sm-12 processing-block">
                      <div className="processing-block-one">
                        <div className="inner-box">
                          <span className="count-text">{s.n}</span>
                          <h3><a href="#" onClick={e => e.preventDefault()}>{s.title}</a></h3>
                          <p>{s.desc}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {/* Tab 2 - Clientes */}
              <div className={`tab${activeTab === 'tab-2' ? ' active-tab' : ''}`}>
                <div className="row clearfix">
                  {[
                    { n:'1', title:'Publica tu necesidad', desc:'Describe el servicio que necesitas, tu ubicación y presupuesto. Es rápido y completamente gratis.' },
                    { n:'2', title:'Compara propuestas', desc:'Recibe propuestas de profesionales verificados, revisa sus perfiles, reseñas y elige el mejor.' },
                    { n:'3', title:'Contrata con confianza', desc:'Confirma el servicio, el profesional llega, hace el trabajo y tú pagas solo cuando estés satisfecho.' },
                  ].map(s => (
                    <div key={s.n} className="col-lg-4 col-md-6 col-sm-12 processing-block">
                      <div className="processing-block-one">
                        <div className="inner-box">
                          <span className="count-text">{s.n}</span>
                          <h3><a href="#" onClick={e => e.preventDefault()}>{s.title}</a></h3>
                          <p>{s.desc}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Team / Técnicos Destacados ────────────────────────── */}
      <section className="team-section centred pt_120 pb_70">
        <div className="auto-container">
          <div className="sec-title pb_60 sec-title-animation animation-style2">
            <span className="sub-title mb_10 title-animation">Técnicos Verificados</span>
            <h2 className="title-animation">Conoce a Nuestros Profesionales</h2>
          </div>
          <div className="row clearfix">
            {(techs.length ? techs : [
              { id:1, full_name:'Carlos Martínez', img:'/assets/images/team/team-1.jpg', rating:'4.9', jobs:120, spec:'Plomero' },
              { id:2, full_name:'Roberto Flores', img:'/assets/images/team/team-2.jpg', rating:'4.8', jobs:95, spec:'Electricista' },
              { id:3, full_name:'Diego Herrera', img:'/assets/images/team/team-3.jpg', rating:'4.7', jobs:87, spec:'Mecánico' },
              { id:4, full_name:'Juan García', img:'/assets/images/team/team-4.jpg', rating:'4.9', jobs:143, spec:'Carpintero' },
            ]).map((t, i) => (
              <div key={t.id || i} className="col-lg-3 col-md-6 col-sm-12 team-block">
                <div className="team-block-one wow fadeInUp animated" data-wow-delay={`${i * 200}ms`} data-wow-duration="1500ms">
                  <div className="inner-box" onClick={() => onView('register')} style={{ cursor:'pointer' }}>
                    <div className="image-box">
                      <figure className="image">
                        {t.profile_image_url
                          ? <img src={t.profile_image_url} alt={t.full_name} />
                          : <img src={t.img || `/assets/images/team/team-${(i % 7) + 1}.jpg`} alt={t.full_name} />}
                      </figure>
                      <figure className="overlay-image">
                        <img src={t.img || `/assets/images/team/team-${(i % 7) + 1}.jpg`} alt={t.full_name} />
                      </figure>
                    </div>
                    <div className="lower-content">
                      <h3><a href="#" onClick={e => e.preventDefault()}>{t.full_name}</a></h3>
                      <span className="designation">{t.spec || 'Técnico Verificado'} · ⭐ {t.rating || Number(t.average_rating || 4.8).toFixed(1)}</span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── News / Blog ───────────────────────────────────────── */}
      <section className="news-section pb_90">
        <div className="auto-container">
          <div className="sec-title centred pb_60 sec-title-animation animation-style2">
            <span className="sub-title mb_10 title-animation">Blog</span>
            <h2 className="title-animation">Últimas Noticias</h2>
          </div>
          <div className="row clearfix">
            {[
              { n:1, date:'Marzo 20, 2026', title:'Cómo preparar tu perfil para conseguir más clientes en ConfiaWork' },
              { n:2, date:'Marzo 19, 2026', title:'5 consejos para contratar un plomero o electricista de confianza' },
              { n:3, date:'Marzo 18, 2026', title:'Historia de éxito: de desempleado a emprendedor con ConfiaWork' },
            ].map((post, i) => (
              <div key={i} className="col-lg-4 col-md-6 col-sm-12 news-block">
                <div className="news-block-one wow fadeInUp animated" data-wow-delay={`${i * 300}ms`} data-wow-duration="1500ms">
                  <div className="inner-box">
                    <div className="bg-layer" style={{ backgroundImage: `url(/assets/images/news/news-${post.n}.jpg)` }}></div>
                    <div className="overlay-bg-layer" style={{ backgroundImage: `url(/assets/images/news/news-${post.n}.jpg)` }}></div>
                    <div className="content-box">
                      <span className="post-date">{post.date}</span>
                      <h4><a href="#" onClick={e => e.preventDefault()}>{post.title}</a></h4>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Subscribe ─────────────────────────────────────────── */}
      <section className="subscribe-section pt_100 pb_100 centred" id="contact-section">
        <div className="bg-layer parallax-bg" data-parallax='{"y": 100}' style={{ backgroundImage: 'url(/assets/images/background/subscribe-bg.jpg)' }}></div>
        <div className="auto-container">
          <div className="content-box">
            <h2>Suscríbete a Nuestro Boletín</h2>
            <div className="form-inner">
              <form onSubmit={e => e.preventDefault()}>
                <div className="form-group">
                  <div className="icon-box"><i className="far fa-envelope"></i></div>
                  <input type="email" name="email" placeholder="Tu correo electrónico" required />
                  <button type="submit" className="theme-btn btn-one">Suscribirme</button>
                </div>
              </form>
            </div>
            <p>Puedes darte de baja en cualquier momento.</p>
          </div>
        </div>
      </section>

      {/* ── Footer ────────────────────────────────────────────── */}
      <footer className="main-footer">
        <div className="widget-section p_relative pt_80 pb_100">
          <div className="auto-container">
            <div className="row clearfix">
              <div className="col-lg-4 col-md-6 col-sm-12 footer-column">
                <div className="footer-widget logo-widget mr_30">
                  <figure className="footer-logo mb_20"><a href="#"><img src="/assets/images/logo.png" alt="ConfiaWork" /></a></figure>
                  <p>Desde 2024, ConfiaWork conecta a profesionales de oficios con miles de clientes que necesitan sus servicios cada día en El Salvador.</p>
                  <div className="download-btn">
                    <a href="#" onClick={e => e.preventDefault()} className="apple-store">
                      <img src="/assets/images/icons/icon-4.png" alt="" />
                      <span>Download on</span>App Store
                    </a>
                    <a href="#" onClick={e => e.preventDefault()} className="play-store">
                      <img src="/assets/images/icons/icon-5.png" alt="" />
                      <span>Get it on</span>Google Play
                    </a>
                  </div>
                </div>
              </div>
              <div className="col-lg-2 col-md-4 col-sm-12 footer-column">
                <div className="footer-widget links-widget">
                  <div className="widget-title"><h4>Para Profesionales</h4></div>
                  <div className="widget-content">
                    <ul className="links-list clearfix">
                      {['Crear Perfil','Buscar Trabajos','Cómo Funciona','Tarifas y Pagos','Consejos y Tips'].map(l => (
                        <li key={l}><a href="#" onClick={e => { e.preventDefault(); onView('register'); }}>{l}</a></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
              <div className="col-lg-2 col-md-4 col-sm-12 footer-column">
                <div className="footer-widget links-widget">
                  <div className="widget-title"><h4>Para Clientes</h4></div>
                  <div className="widget-content">
                    <ul className="links-list clearfix">
                      {['Contratar Servicio','Plomeros','Electricistas','Mecánicos','Pintores'].map(l => (
                        <li key={l}><a href="#" onClick={e => { e.preventDefault(); onView('register'); }}>{l}</a></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
              <div className="col-lg-2 col-md-4 col-sm-12 footer-column">
                <div className="footer-widget links-widget">
                  <div className="widget-title"><h4>Empresa</h4></div>
                  <div className="widget-content">
                    <ul className="links-list clearfix">
                      {['Quiénes Somos','Trabaja con Nosotros','Alianzas','Blog','Prensa'].map(l => (
                        <li key={l}><a href="#" onClick={e => e.preventDefault()}>{l}</a></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
              <div className="col-lg-2 col-md-4 col-sm-12 footer-column">
                <div className="footer-widget links-widget">
                  <div className="widget-title"><h4>Ayuda y Soporte</h4></div>
                  <div className="widget-content">
                    <ul className="links-list clearfix">
                      {[
                        { label: 'Contáctanos', href: '#' },
                        { label: 'Preguntas Frecuentes', href: '#' },
                        { label: 'Centro de Ayuda', href: '#' },
                        { label: 'Política de Privacidad', href: '/privacy.html' },
                        { label: 'Términos y Condiciones', href: '/terms.html' },
                      ].map(({ label, href }) => (
                        <li key={label}><a href={href} target={href.startsWith('/') ? '_blank' : undefined} rel={href.startsWith('/') ? 'noopener' : undefined}>{label}</a></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="footer-bottom">
          <div className="auto-container">
            <div className="bottom-inner">
              <div className="copyright"><p>Copyright © 2026 <a href="#">ConfiaWork</a> · Todos los derechos reservados.</p></div>
              <ul className="social-links">
                <li><h5>Síguenos:</h5></li>
                <li><a href="#"><i className="icon-22"></i></a></li>
                <li><a href="#"><i className="icon-23"></i></a></li>
                <li><a href="#"><i className="icon-24"></i></a></li>
                <li><a href="#"><i className="icon-25"></i></a></li>
              </ul>
            </div>
          </div>
        </div>
      </footer>

      {/* ── Scroll to Top ─────────────────────────────────────── */}
      <div className="scroll-to-top">
        <svg className="scroll-top-inner" viewBox="-1 -1 102 102">
          <path d="M50,1 a49,49 0 0,1 0,98 a49,49 0 0,1 0,-98" />
        </svg>
      </div>

    </div>
  );
}


/* ═══════════════════════════════════════════════════════════
   LOGIN PAGE
   ═══════════════════════════════════════════════════════════ */
function LoginPage({ onView }) {
  const { loginWithToken } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ identifier: '', password: '' });
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [loginError, setLoginError] = useState('');
  const set = (k, v) => { setForm(f => ({ ...f, [k]: v })); setLoginError(''); };

  const submit = async (e) => {
    e.preventDefault();
    setLoginError('');
    const isEmail = form.identifier.includes('@');
    const body = isEmail
      ? { email: form.identifier.trim(), password: form.password }
      : { phone: '+503' + form.identifier.replace(/[^0-9]/g, ''), password: form.password };
    setLoading(true);
    try {
      const d = await apiFetch('/auth/login', { method: 'POST', body });
      const u = await loginWithToken(d.token);
      toast.success('¡Bienvenido de vuelta!');
      navigate(u?.role === 'admin' ? '/admin' : u?.role === 'client' ? '/new-order' : '/dashboard', { replace: true });
    } catch (err) {
      const msg = err.message || '';
      if (msg.toLowerCase().includes('credencial') || msg.toLowerCase().includes('contraseña') || msg.toLowerCase().includes('incorrect') || msg.startsWith('HTTP 4')) {
        setLoginError('El usuario o contraseña que ingresaste es incorrecto. Verifica e intenta de nuevo.');
      } else {
        setLoginError(friendlyError(err) || 'Ocurrió un error. Intenta de nuevo.');
      }
    } finally {
      setLoading(false);
    }
  };

  const loginGoogle = async () => {
    setGoogleLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID });
      const result = await signInWithPopup(firebaseAuth, provider);
      const idToken = await result.user.getIdToken();
      const d = await apiFetch('/auth/google-auth', { method: 'POST', body: { idToken } });
      const u = await loginWithToken(d.token);
      toast.success('¡Bienvenido!');
      navigate(u?.role === 'admin' ? '/admin' : u?.role === 'client' ? '/new-order' : '/dashboard', { replace: true });
    } catch (err) {
      const _msg = friendlyError(err); if (_msg) toast.error(_msg);
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">
          <div className="land-logo" style={{justifyContent:'center'}}>
            <div className="land-logo-icon"><span className="mi">handshake</span></div>
            <div className="land-logo-text">Confia<span>Work</span></div>
          </div>
        </div>
        <h2 className="auth-title">Iniciar sesión</h2>
        <p className="auth-sub">Bienvenido de vuelta a ConfiaWork</p>
        <form className="auth-form" onSubmit={submit}>
          <div className="form-group">
            <label className="form-label">Teléfono o correo electrónico</label>
            <input className="form-input" type="text" placeholder="7777-1234 o correo@ejemplo.com" required
              value={form.identifier} onChange={e => set('identifier', e.target.value)} autoComplete="username"
              style={loginError ? {borderColor:'#ef4444'} : {}} />
          </div>
          <div className="form-group">
            <label className="form-label">Contraseña</label>
            <div style={{position:'relative'}}>
              <input className="form-input" type={showPw ? 'text' : 'password'} placeholder="••••••••" required
                value={form.password} onChange={e => set('password', e.target.value)} autoComplete="current-password"
                style={{paddingRight:44, ...(loginError ? {borderColor:'#ef4444'} : {})}} />
              <button type="button" onClick={() => setShowPw(v => !v)} style={{position:'absolute',right:10,top:'50%',transform:'translateY(-50%)',background:'none',border:'none',cursor:'pointer',color:'#6B7280',padding:4,display:'flex',alignItems:'center'}}>
                <span className="mi" style={{fontSize:20}}>{showPw ? 'visibility_off' : 'visibility'}</span>
              </button>
            </div>
          </div>
          {loginError && (
            <div style={{display:'flex',alignItems:'flex-start',gap:8,background:'#fff5f5',border:'1.5px solid #fca5a5',borderRadius:10,padding:'10px 14px',marginBottom:4}}>
              <span className="mi" style={{color:'#ef4444',fontSize:18,flexShrink:0,marginTop:1}}>error_outline</span>
              <span style={{fontSize:'.875rem',color:'#b91c1c',lineHeight:1.5}}>{loginError}</span>
            </div>
          )}
          <button className="btn btn-primary" type="submit" disabled={loading} style={{width:'100%'}}>
            {loading ? <Spinner /> : <><span className="mi">login</span> Entrar</>}
          </button>
          <div style={{textAlign:'right',marginTop:8}}>
            <a href="#" onClick={e => { e.preventDefault(); navigate('/forgot-password'); }} style={{fontSize:'.82rem',color:'var(--primary)'}}>¿Olvidaste tu contraseña?</a>
          </div>
        </form>
        <div className="auth-divider"><span>o continúa con</span></div>
        <button className="btn-google" onClick={loginGoogle} disabled={googleLoading} type="button">
          {googleLoading ? <Spinner /> : <><svg width="18" height="18" viewBox="0 0 48 48" style={{marginRight:8}}><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/><path fill="none" d="M0 0h48v48H0z"/></svg> Continuar con Google</>}
        </button>
        <div className="auth-footer">
          ¿No tienes cuenta? <a href="#" onClick={e => { e.preventDefault(); navigate('/register'); }}>Regístrate gratis</a>
          <br /><br />
          <a href="#" onClick={e => { e.preventDefault(); navigate('/'); }} style={{color:'var(--gray)'}}>← Volver al inicio</a>
          <br /><br />
          <span style={{fontSize:'.78rem',color:'var(--gray)'}}>Al continuar aceptas nuestra{' '}
            <a href="/privacy.html" target="_blank" rel="noopener">Política de Privacidad</a>{' '}y los{' '}
            <a href="/terms.html" target="_blank" rel="noopener">Términos de Servicio</a>.
          </span>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   REGISTER PAGE — 3-step: Phone → OTP → Details
   ═══════════════════════════════════════════════════════════ */
function RegisterPage({ onView, initialRole }) {
  const { loginWithToken } = useAuth();
  const toast = useToast();
  const { role: routeRole } = useParams();
  const navigate = useNavigate();
  // step 1 = phone, step 2 = OTP verification, step 3 = name+password
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({ full_name: '', phone: '', otp: '', password: '', password2: '', role: initialRole ?? routeRole ?? 'client' });
  const [loading, setLoading] = useState(false);
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [showPw, setShowPw] = useState(false);
  const [showPw2, setShowPw2] = useState(false);
  const recaptchaVerifierRef = useRef(null);
  const recaptchaContainerRef = useRef(null);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Resend countdown
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  // Cleanup on unmount
  useEffect(() => {
    return () => { try { recaptchaVerifierRef.current?.clear(); } catch (_) {} recaptchaVerifierRef.current = null; };
  }, []);

  const clearRecaptcha = () => {
    try { recaptchaVerifierRef.current?.clear(); } catch (_) {}
    recaptchaVerifierRef.current = null;
    // Wipe the container completely so no stale widget/ID remains
    if (recaptchaContainerRef.current) recaptchaContainerRef.current.innerHTML = '';
  };

  const sendOTP = async (e) => {
    if (e) e.preventDefault();
    const digits = form.phone.replace(/[^0-9]/g, '');
    if (digits.length < 8) { toast.error('Ingresa un número de teléfono válido (8 dígitos)'); return; }
    setLoading(true);
    try {
      // Check if phone already exists BEFORE spending an OTP/SMS
      const check = await apiFetch(`/auth/check-phone?phone=${encodeURIComponent(digits)}`);
      if (check.exists) {
        toast.info('Este número ya está registrado. ¡Inicia sesión!');
        navigate('/login');
        return;
      }
    } catch (_) { /* non-fatal, proceed */ }
    clearRecaptcha();
    try {
      // Create a fresh child div with a unique ID each time to avoid
      // Google reCAPTCHA SDK "already rendered in this element" error
      const anchor = document.createElement('div');
      anchor.id = `rc-reg-${Date.now()}`;
      recaptchaContainerRef.current.appendChild(anchor);
      const verifier = new RecaptchaVerifier(firebaseAuth, anchor.id, { size: 'invisible', callback: () => {} });
      recaptchaVerifierRef.current = verifier;
      const result = await signInWithPhoneNumber(firebaseAuth, `+503${digits}`, verifier);
      setConfirmationResult(result);
      setResendCooldown(60);
      setStep(2);
      toast.success('Código enviado a +503 ' + digits);
    } catch (err) {
      clearRecaptcha();
      const msg = friendlyError(err);
      if (msg) toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const verifyOTP = async (e) => {
    e.preventDefault();
    if (!form.otp || form.otp.replace(/\D/g,'').length < 6) { toast.error('Ingresa el código de 6 dígitos'); return; }
    setLoading(true);
    try {
      const result = await confirmationResult.confirm(form.otp.replace(/\D/g,''));
      setFirebaseUser(result.user);
      setStep(3);
    } catch (err) {
      const msg = friendlyError(err);
      if (msg) toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.full_name.trim()) { toast.error('Ingresa tu nombre completo'); return; }
    if (form.password.length < 6) { toast.error('La contraseña debe tener al menos 6 caracteres'); return; }
    if (form.password !== form.password2) { toast.error('Las contraseñas no coinciden'); return; }
    setLoading(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const d = await apiFetch('/auth/phone-register', { method: 'POST', body: {
        idToken, name: form.full_name.trim(), password: form.password, role: form.role,
      }});
      await loginWithToken(d.token);
      toast.success('¡Cuenta creada! Bienvenido/a a ConfiaWork');
      navigate(form.role === 'client' ? '/new-order' : '/dashboard', { replace: true });
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  const roleBadge = (role) => (
    <div style={{display:'flex',alignItems:'center',justifyContent:'center',gap:10,marginBottom:18,background:role==='client'?'#EEF2FF':'#ECFDF5',borderRadius:12,padding:'12px 16px'}}>
      <span className="mi" style={{fontSize:22,color:role==='client'?'#6366F1':'#10B981'}}>{role==='client'?'person':'engineering'}</span>
      <div>
        <div style={{fontWeight:700,fontSize:'.95rem',color:role==='client'?'#4338CA':'#065F46'}}>
          {role==='client' ? 'Registrándote como Cliente' : 'Registrándote como Técnico'}
        </div>
        <div style={{fontSize:'.78rem',color:'#6B7280'}}>
          {role==='client' ? 'Podrás contratar servicios' : 'Podrás ofrecer tus servicios'}
          {' · '}<a href="#" style={{color:'inherit',textDecoration:'underline'}} onClick={e => { e.preventDefault(); const nr = role==='client'?'technician':'client'; set('role',nr); }}>Cambiar</a>
        </div>
      </div>
    </div>
  );

  const STEP_LABELS = ['Teléfono', 'Verificar', 'Datos'];

  return (
    <div className="auth-page">
      {/* Invisible reCAPTCHA anchor — children injected dynamically with unique IDs */}
      <div ref={recaptchaContainerRef} style={{position:'absolute',bottom:0,left:0}} />

      <div className="auth-card" style={{maxWidth:460}}>
        <div className="auth-logo">
          <div className="land-logo" style={{justifyContent:'center'}}>
            <div className="land-logo-icon"><span className="mi">handshake</span></div>
            <div className="land-logo-text">Confia<span>Work</span></div>
          </div>
        </div>

        {/* Step indicator — 3 steps */}
        <div style={{display:'flex',alignItems:'center',justifyContent:'center',gap:4,marginBottom:20}}>
          {[1,2,3].map(s => (
            <React.Fragment key={s}>
              <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:4}}>
                <div style={{width:28,height:28,borderRadius:'50%',display:'flex',alignItems:'center',justifyContent:'center',fontWeight:700,fontSize:'.8rem',
                  background: s < step ? 'var(--primary)' : s === step ? 'var(--primary)' : '#E5E7EB',
                  color: s <= step ? '#fff' : '#9CA3AF',
                  boxShadow: s === step ? '0 0 0 3px rgba(99,102,241,.2)' : 'none',
                  transition:'all .3s'}}>
                  {s < step ? <span className="mi" style={{fontSize:15}}>check</span> : s}
                </div>
                <span style={{fontSize:'.68rem',color: s === step ? 'var(--primary)' : '#9CA3AF',fontWeight: s===step?600:400}}>{STEP_LABELS[s-1]}</span>
              </div>
              {s < 3 && <div style={{width:36,height:2,background: step>s?'var(--primary)':'#E5E7EB',borderRadius:2,marginBottom:18,transition:'background .3s'}}/>}
            </React.Fragment>
          ))}
        </div>

        <h2 style={{textAlign:'center',fontWeight:800,fontSize:'1.25rem',marginBottom:4}}>
          {step===1 ? 'Ingresa tu teléfono' : step===2 ? 'Verifica tu número' : 'Completa tu registro'}
        </h2>
        <p className="auth-sub" style={{textAlign:'center',marginBottom:20}}>
          {step===1 ? 'Te enviaremos un código de verificación por SMS' : step===2 ? `Código enviado a +503 ${form.phone}` : 'Ya casi terminas, un poco más'}
        </p>

        {/* ── STEP 1: Role + Phone ── */}
        {step === 1 && (
          <form className="auth-form" onSubmit={sendOTP}>
            {initialRole ? roleBadge(form.role) : (
              <div style={{marginBottom:16}}>
                <div className="form-label" style={{marginBottom:8}}>¿Cómo usarás ConfiaWork?</div>
                <div className="role-selector">
                  {[
                    { role: 'client', icon: 'person', title: 'Soy cliente', desc: 'Busco técnicos' },
                    { role: 'technician', icon: 'engineering', title: 'Soy técnico', desc: 'Ofrezco servicios' },
                  ].map(r => (
                    <div key={r.role} className={`role-option ${form.role===r.role?'selected':''}`} onClick={() => set('role', r.role)}>
                      <span className="mi">{r.icon}</span>
                      <div className="role-option-title">{r.title}</div>
                      <div className="role-option-desc">{r.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="form-group">
              <label className="form-label">Número de teléfono</label>
              <div className="phone-input-wrap">
                <span className="phone-prefix">🇸🇻 +503</span>
                <input className="form-input phone-with-prefix" type="tel" placeholder="7777-1234" required autoFocus
                  value={form.phone} onChange={e => set('phone', e.target.value)} autoComplete="tel" />
              </div>
            </div>
            <button className="btn btn-primary" type="submit" disabled={loading} style={{width:'100%',marginTop:4}}>
              {loading ? <Spinner /> : <><span className="mi">sms</span> Enviar código de verificación</>}
            </button>
            <div className="auth-footer" style={{marginTop:20}}>
              ¿Ya tienes cuenta? <a href="#" onClick={e => { e.preventDefault(); navigate('/login'); }}>Inicia sesión</a>
            </div>
            <div style={{textAlign:'center',marginTop:10}}>
              <a href="#" onClick={e => { e.preventDefault(); navigate('/'); }} style={{color:'var(--gray)',fontSize:'.85rem'}}>← Volver al inicio</a>
            </div>
          </form>
        )}

        {/* ── STEP 2: OTP ── */}
        {step === 2 && (
          <form className="auth-form" onSubmit={verifyOTP}>
            {/* Phone chip */}
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:20,background:'#F3F4F6',borderRadius:12,padding:'10px 14px'}}>
              <span className="mi" style={{color:'var(--primary)'}}>phone_iphone</span>
              <div style={{flex:1}}>
                <div style={{fontSize:'.8rem',color:'#6B7280'}}>Enviado a</div>
                <div style={{fontWeight:600}}>+503 {form.phone}</div>
              </div>
              <a href="#" style={{fontSize:'.8rem',color:'var(--primary)',textDecoration:'none'}} onClick={e => { e.preventDefault(); setStep(1); }}>Cambiar</a>
            </div>

            <div className="form-group">
              <label className="form-label">Código de 6 dígitos</label>
              <input className="form-input" type="text" inputMode="numeric" pattern="[0-9 ]*"
                placeholder="_ _ _ _ _ _" required autoFocus maxLength={7}
                value={form.otp} onChange={e => set('otp', e.target.value)}
                style={{fontSize:'1.4rem',letterSpacing:'0.3em',textAlign:'center',fontWeight:700}} />
              <div style={{fontSize:'.78rem',color:'#6B7280',marginTop:6,textAlign:'center'}}>
                Revisa tus mensajes de texto (SMS)
              </div>
            </div>

            <button className="btn btn-primary" type="submit" disabled={loading} style={{width:'100%',marginTop:4}}>
              {loading ? <Spinner /> : <><span className="mi">verified</span> Verificar código</>}
            </button>

            <div style={{textAlign:'center',marginTop:14,fontSize:'.85rem',color:'#6B7280'}}>
              {resendCooldown > 0
                ? <>¿No recibiste el código? Reenviar en <strong>{resendCooldown}s</strong></>
                : <>¿No recibiste el código?{' '}
                    <a href="#" style={{color:'var(--primary)'}} onClick={e => { e.preventDefault(); sendOTP(); }}>Reenviar SMS</a>
                  </>
              }
            </div>
          </form>
        )}

        {/* ── STEP 3: Name + Password ── */}
        {step === 3 && (
          <form className="auth-form" onSubmit={submit}>
            {/* Verified phone chip */}
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:18,background:'#ECFDF5',borderRadius:12,padding:'10px 14px'}}>
              <span className="mi" style={{color:'#10B981'}}>verified</span>
              <div style={{flex:1}}>
                <div style={{fontSize:'.8rem',color:'#065F46'}}>Teléfono verificado</div>
                <div style={{fontWeight:600,color:'#065F46'}}>+503 {form.phone}</div>
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Nombre completo</label>
              <input className="form-input" type="text" placeholder="Juan Pérez" required autoFocus
                value={form.full_name} onChange={e => set('full_name', e.target.value)} autoComplete="name" />
            </div>
            <div className="form-group">
              <label className="form-label">Contraseña</label>
              <div style={{position:'relative'}}>
                <input className="form-input" type={showPw ? 'text' : 'password'} placeholder="Mínimo 6 caracteres" required
                  value={form.password} onChange={e => set('password', e.target.value)} autoComplete="new-password" style={{paddingRight:44}} />
                <button type="button" onClick={() => setShowPw(v => !v)} style={{position:'absolute',right:10,top:'50%',transform:'translateY(-50%)',background:'none',border:'none',cursor:'pointer',color:'#6B7280',padding:4,display:'flex',alignItems:'center'}}>
                  <span className="mi" style={{fontSize:20}}>{showPw ? 'visibility_off' : 'visibility'}</span>
                </button>
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Confirmar contraseña</label>
              <div style={{position:'relative'}}>
                <input className="form-input" type={showPw2 ? 'text' : 'password'} placeholder="Repite tu contraseña" required
                  value={form.password2} onChange={e => set('password2', e.target.value)} autoComplete="new-password" style={{paddingRight:44}} />
                <button type="button" onClick={() => setShowPw2(v => !v)} style={{position:'absolute',right:10,top:'50%',transform:'translateY(-50%)',background:'none',border:'none',cursor:'pointer',color:'#6B7280',padding:4,display:'flex',alignItems:'center'}}>
                  <span className="mi" style={{fontSize:20}}>{showPw2 ? 'visibility_off' : 'visibility'}</span>
                </button>
              </div>
            </div>

            <button className="btn btn-primary" type="submit" disabled={loading} style={{width:'100%',marginTop:4}}>
              {loading ? <Spinner /> : <><span className="mi">person_add</span> Crear cuenta</>}
            </button>

            <div className="auth-footer" style={{marginTop:16}}>
              <span style={{fontSize:'.78rem',color:'var(--gray)'}}>Al registrarte aceptas nuestra{' '}
                <a href="/privacy.html" target="_blank" rel="noopener">Política de Privacidad</a>{' '}y los{' '}
                <a href="/terms.html" target="_blank" rel="noopener">Términos de Servicio</a>.
              </span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   FORGOT PASSWORD PAGE — Phone OTP → New Password
   ═══════════════════════════════════════════════════════════ */
function ForgotPasswordPage({ onView }) {
  const { loginWithToken } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showPw2, setShowPw2] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const recaptchaVerifierRef = useRef(null);
  const recaptchaContainerRef = useRef(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  // Cleanup on unmount
  useEffect(() => {
    return () => { try { recaptchaVerifierRef.current?.clear(); } catch (_) {} recaptchaVerifierRef.current = null; };
  }, []);

  const clearRecaptcha = () => {
    try { recaptchaVerifierRef.current?.clear(); } catch (_) {}
    recaptchaVerifierRef.current = null;
    if (recaptchaContainerRef.current) recaptchaContainerRef.current.innerHTML = '';
  };

  const sendOTP = async (e) => {
    e.preventDefault();
    const digits = phone.replace(/[^0-9]/g, '');
    if (digits.length < 8) { toast.error('Ingresa un número de teléfono válido (8 dígitos)'); return; }
    setLoading(true);
    clearRecaptcha();
    try {
      // Fresh child div with unique ID avoids "already rendered in this element" from Google SDK
      const anchor = document.createElement('div');
      anchor.id = `rc-fp-${Date.now()}`;
      recaptchaContainerRef.current.appendChild(anchor);
      const verifier = new RecaptchaVerifier(firebaseAuth, anchor.id, { size: 'invisible', callback: () => {} });
      recaptchaVerifierRef.current = verifier;
      const result = await signInWithPhoneNumber(firebaseAuth, `+503${digits}`, verifier);
      setConfirmationResult(result);
      setResendCooldown(60);
      setStep(2);
      toast.success('Código enviado a +503 ' + digits);
    } catch (err) {
      clearRecaptcha();
      const msg = friendlyError(err);
      if (msg) toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const verifyOTP = async (e) => {
    e.preventDefault();
    if (!otp || otp.replace(/\D/g,'').length < 6) { toast.error('Ingresa el código de 6 dígitos'); return; }
    setLoading(true);
    try {
      const result = await confirmationResult.confirm(otp.replace(/\D/g,''));
      setFirebaseUser(result.user);
      setStep(3);
    } catch (err) {
      const msg = friendlyError(err);
      if (msg) toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const resetPassword = async (e) => {
    e.preventDefault();
    if (newPw.length < 6) { toast.error('La contraseña debe tener al menos 6 caracteres'); return; }
    if (newPw !== confirmPw) { toast.error('Las contraseñas no coinciden'); return; }
    setLoading(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const d = await apiFetch('/auth/phone-reset-password', { method: 'POST', body: { idToken, new_password: newPw } });
      await loginWithToken(d.token);
      toast.success('¡Contraseña actualizada! Bienvenido de vuelta');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div ref={recaptchaContainerRef} style={{position:'absolute',bottom:0,left:0}} />
      <div className="auth-card">
        <div className="auth-logo">
          <div className="land-logo" style={{justifyContent:'center'}}>
            <div className="land-logo-icon"><span className="mi">handshake</span></div>
            <div className="land-logo-text">Confia<span>Work</span></div>
          </div>
        </div>
        <h2 className="auth-title">Recuperar contraseña</h2>
        <p className="auth-sub">
          {step === 1 ? 'Ingresa tu número de teléfono registrado' : step === 2 ? `Código enviado a +503 ${phone}` : 'Crea tu nueva contraseña'}
        </p>

        {step === 1 && (
          <form className="auth-form" onSubmit={sendOTP}>
            <div className="form-group">
              <label className="form-label">Número de teléfono</label>
              <div className="phone-input-wrap">
                <span className="phone-prefix">🇸🇻 +503</span>
                <input className="form-input phone-with-prefix" type="tel" placeholder="7777-1234" required autoFocus
                  value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" />
              </div>
            </div>
            <button className="btn btn-primary" type="submit" disabled={loading} style={{width:'100%'}}>
              {loading ? <Spinner /> : <><span className="mi">sms</span> Enviar código</>}
            </button>
            <div className="auth-footer" style={{marginTop:16}}>
              <a href="#" onClick={e => { e.preventDefault(); navigate('/login'); }} style={{color:'var(--gray)',fontSize:'.85rem'}}>← Volver al inicio de sesión</a>
            </div>
          </form>
        )}

        {step === 2 && (
          <form className="auth-form" onSubmit={verifyOTP}>
            <div className="form-group">
              <label className="form-label">Código de 6 dígitos</label>
              <input className="form-input" type="text" inputMode="numeric" placeholder="123456" required autoFocus
                maxLength={6} value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g,''))} autoComplete="one-time-code" />
            </div>
            <button className="btn btn-primary" type="submit" disabled={loading} style={{width:'100%'}}>
              {loading ? <Spinner /> : <><span className="mi">verified</span> Verificar código</>}
            </button>
            {resendCooldown > 0
              ? <p style={{textAlign:'center',color:'#9CA3AF',fontSize:'.82rem',marginTop:10}}>Reenviar en {resendCooldown}s</p>
              : <p style={{textAlign:'center',marginTop:10}}><a href="#" onClick={e => { e.preventDefault(); sendOTP(e); }} style={{fontSize:'.82rem',color:'var(--primary)'}}>Reenviar código</a></p>
            }
          </form>
        )}

        {step === 3 && (
          <form className="auth-form" onSubmit={resetPassword}>
            <div className="form-group">
              <label className="form-label">Nueva contraseña</label>
              <div style={{position:'relative'}}>
                <input className="form-input" type={showPw ? 'text' : 'password'} placeholder="Mínimo 6 caracteres" required autoFocus
                  value={newPw} onChange={e => setNewPw(e.target.value)} autoComplete="new-password" style={{paddingRight:44}} />
                <button type="button" onClick={() => setShowPw(v => !v)} style={{position:'absolute',right:10,top:'50%',transform:'translateY(-50%)',background:'none',border:'none',cursor:'pointer',color:'#6B7280',padding:4,display:'flex',alignItems:'center'}}>
                  <span className="mi" style={{fontSize:20}}>{showPw ? 'visibility_off' : 'visibility'}</span>
                </button>
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Confirmar contraseña</label>
              <div style={{position:'relative'}}>
                <input className="form-input" type={showPw2 ? 'text' : 'password'} placeholder="Repite tu contraseña" required
                  value={confirmPw} onChange={e => setConfirmPw(e.target.value)} autoComplete="new-password" style={{paddingRight:44}} />
                <button type="button" onClick={() => setShowPw2(v => !v)} style={{position:'absolute',right:10,top:'50%',transform:'translateY(-50%)',background:'none',border:'none',cursor:'pointer',color:'#6B7280',padding:4,display:'flex',alignItems:'center'}}>
                  <span className="mi" style={{fontSize:20}}>{showPw2 ? 'visibility_off' : 'visibility'}</span>
                </button>
              </div>
            </div>
            <button className="btn btn-primary" type="submit" disabled={loading} style={{width:'100%'}}>
              {loading ? <Spinner /> : <><span className="mi">lock_reset</span> Actualizar contraseña</>}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   APP SHELL COMPONENTS
   ═══════════════════════════════════════════════════════════ */
function NotificationsPanel({ open, onClose }) {
  const [notifs, setNotifs] = useState([]);
  const toast = useToast();
  const TYPE_ICONS = { info:'info', success:'check_circle', error:'error', warning:'warning' };

  useEffect(() => {
    if (!open) return;
    apiFetch('/notifications').then(d => setNotifs(d.notifications || [])).catch(() => {});
  }, [open]);

  const markRead = async (id) => {
    await apiFetch(`/notifications/${id}/read`, { method: 'PUT' }).catch(() => {});
    setNotifs(ns => ns.map(n => n.id === id ? { ...n, is_read: 1 } : n));
  };
  const markAll = async () => {
    await apiFetch('/notifications', { method: 'PUT' }).catch(() => {});
    setNotifs(ns => ns.map(n => ({ ...n, is_read: 1 })));
  };

  if (!open) return null;
  return (
    <Modal open={open} onClose={onClose} title="Notificaciones"
      footer={<button className="btn btn-ghost btn-sm" onClick={markAll}>Marcar todas como leídas</button>}>
      {notifs.length === 0
        ? <EmptyState icon="notifications_none" title="Sin notificaciones" desc="Aquí aparecerán tus alertas" />
        : <div className="notif-panel" style={{maxHeight:400,overflowY:'auto'}}>
            {notifs.map(n => (
              <div key={n.id} className={`notif-item ${!n.is_read ? 'unread' : ''}`} onClick={() => markRead(n.id)}>
                <div className={`notif-icon notif-icon-${n.type || 'info'}`}>
                  <span className="mi">{TYPE_ICONS[n.type] || 'info'}</span>
                </div>
                <div style={{flex:1}}>
                  <div className="notif-title">{n.title}</div>
                  <div className="notif-msg">{n.message}</div>
                  <div className="notif-time">{timeAgo(n.created_at)}</div>
                </div>
              </div>
            ))}
          </div>}
    </Modal>
  );
}

function Sidebar({ role, activeTab, setTab, onLogout, onClose }) {
  const CLIENT_TABS = [
    { section: 'Principal' },
    { id: 'dashboard', icon: 'dashboard', label: 'Dashboard' },
    { id: 'new-order', icon: 'add_circle', label: 'Nueva orden' },
    { id: 'my-orders', icon: 'list_alt', label: 'Mis órdenes' },
    { section: 'Explorar' },
    { id: 'explore-techs', icon: 'search', label: 'Buscar técnicos' },
    { section: 'Cuenta' },
    { id: 'membership', icon: 'workspace_premium', label: 'Membresía' },
    { id: 'addresses', icon: 'location_on', label: 'Mis direcciones' },
    { id: 'profile', icon: 'manage_accounts', label: 'Mi perfil' },
  ];
  const TECH_TABS = [
    { section: 'Principal' },
    { id: 'dashboard', icon: 'dashboard', label: 'Dashboard' },
    { id: 'available-orders', icon: 'search', label: 'Órdenes disponibles' },
    { id: 'my-proposals', icon: 'local_offer', label: 'Mis propuestas' },
    { id: 'my-orders', icon: 'list_alt', label: 'Mis trabajos' },
    { section: 'Servicios' },
    { id: 'my-services', icon: 'home_repair_service', label: 'Mis servicios' },
    { id: 'messages', icon: 'chat', label: 'Mensajes' },
    { section: 'Cuenta' },
    { id: 'kyc', icon: 'verified_user', label: 'Verificación KYC' },
    { id: 'medals', icon: 'military_tech', label: 'Medallas' },
    { id: 'membership', icon: 'workspace_premium', label: 'Membresía' },
    { id: 'profile', icon: 'manage_accounts', label: 'Mi perfil' },
  ];
  const ADMIN_TABS = [
    { section: 'Overview' },
    { id: 'dashboard', icon: 'dashboard', label: 'Dashboard' },
    { section: 'Gestión' },
    { id: 'users', icon: 'people', label: 'Usuarios' },
    { id: 'orders', icon: 'receipt_long', label: 'Órdenes' },
    { id: 'kyc-queue', icon: 'assignment_ind', label: 'Cola KYC' },
    { id: 'disputes', icon: 'gavel', label: 'Disputas' },
    { section: 'Catálogo' },
    { id: 'catalog', icon: 'category', label: 'Categorías y servicios' },
    { section: 'Sistema' },
    { id: 'payments', icon: 'payments', label: 'Pagos' },
    { id: 'payment-gateway', icon: 'account_balance', label: 'Pasarela de pagos' },
    { id: 'settings', icon: 'settings', label: 'Configuración' },
    { id: 'broadcast', icon: 'campaign', label: 'Notificaciones' },
  ];
  const tabs = role === 'admin' ? ADMIN_TABS : role === 'technician' ? TECH_TABS : CLIENT_TABS;

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="land-logo-icon"><span className="mi">handshake</span></div>
        <div className="land-logo-text">Confia<span style={{color:'var(--accent)'}}>Work</span></div>
        <button className="sidebar-close-btn btn-icon" onClick={onClose} aria-label="Cerrar menú">
          <span className="mi">close</span>
        </button>
      </div>
      <nav className="sidebar-nav">
        {tabs.map((t, i) =>
          t.section
            ? <div key={i} className="nav-section-label">{t.section}</div>
            : <button key={t.id} className={`nav-item ${activeTab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
                <span className="mi">{t.icon}</span>{t.label}
              </button>
        )}
      </nav>
      <div className="sidebar-footer">
        <button className="nav-item" onClick={onLogout} style={{width:'100%',color:'var(--red)'}}>
          <span className="mi">logout</span> Cerrar sesión
        </button>
      </div>
    </aside>
  );
}

function AppHeader({ title, onToggleSidebar, notifCount, onNotif }) {
  return (
    <header className="app-header">
      <button className="header-toggle btn-icon" onClick={onToggleSidebar}><span className="mi">menu</span></button>
      <span className="header-title">{title}</span>
      <div className="header-actions">
        <button className="notif-btn btn-icon" onClick={onNotif}>
          <span className="mi">notifications</span>
          {notifCount > 0 && <span className="notif-dot"></span>}
        </button>
      </div>
    </header>
  );
}

function BottomNav({ role, activeTab, setTab, notifCount, unreadChat }) {
  const CLIENT_ITEMS = [
    { id: 'new-order',     icon: 'add_circle',   label: 'Nueva orden' },
    { id: 'my-orders',     icon: 'list_alt',      label: 'Mis órdenes' },
    { id: 'explore-techs', icon: 'search',        label: 'Explorar' },
    { id: 'profile',       icon: 'person',        label: 'Perfil' },
  ];
  const TECH_ITEMS = [
    { id: 'available-orders', icon: 'search',        label: 'Disponibles' },
    { id: 'dashboard',        icon: 'dashboard',     label: 'Dashboard' },
    { id: 'messages',         icon: 'chat',          label: 'Mensajes', badge: true },
    { id: 'my-orders',        icon: 'list_alt',      label: 'Trabajos' },
    { id: 'profile',          icon: 'person',        label: 'Perfil' },
  ];
  const ADMIN_ITEMS = [
    { id: 'dashboard', icon: 'dashboard',      label: 'Dashboard' },
    { id: 'orders',    icon: 'receipt_long',   label: 'Órdenes' },
    { id: 'users',     icon: 'people',         label: 'Usuarios' },
    { id: 'profile',   icon: 'person',         label: 'Perfil' },
  ];
  const items = role === 'admin' ? ADMIN_ITEMS : role === 'technician' ? TECH_ITEMS : CLIENT_ITEMS;

  return (
    <nav className="bottom-nav">
      {items.map(item => {
        const isActive = activeTab === item.id;
        const showDot = (item.id === 'available-orders' && notifCount > 0) || (item.badge && unreadChat > 0);
        return (
          <button key={item.id} className={`bottom-nav-item${isActive ? ' active' : ''}`} onClick={() => setTab(item.id)}>
            <span className="mi">{item.icon}</span>
            {showDot && <span className="bnav-dot">{item.badge && unreadChat > 0 ? unreadChat : ''}</span>}
            <span className="label">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}


/* ═══════════════════════════════════════════════════════════
   CLIENT: DASHBOARD
   ═══════════════════════════════════════════════════════════ */
/* ═══════════════════════════════════════════════════════════
   SUBSCRIPTION MODAL
   ═══════════════════════════════════════════════════════════ */
function SubscriptionModal({ onClose, onSuccess }) {
  const toast = useToast();
  const [step, setStep] = useState('plan'); // plan | payment | success
  const [loading, setLoading] = useState(false);
  const [card, setCard] = useState({ number: '', expiry: '', cvv: '', holder: '' });
  const [txInfo, setTxInfo] = useState(null);

  const fmtCard = v => v.replace(/\D/g,'').slice(0,16).replace(/(.{4})/g,'$1 ').trim();
  const fmtExp  = v => { const d = v.replace(/\D/g,'').slice(0,4); return d.length > 2 ? d.slice(0,2)+'/'+d.slice(2) : d; };

  const cardBrand = () => {
    const d = card.number.replace(/\D/g,'');
    if (d[0]==='4') return { icon:'credit_card', label:'Visa', color:'#1a1f71' };
    if (d[0]==='5') return { icon:'credit_card', label:'Mastercard', color:'#eb001b' };
    if (d[0]==='3') return { icon:'credit_card', label:'Amex', color:'#007bc1' };
    return { icon:'credit_card', label:'', color:'#64748b' };
  };

  const submitPayment = async () => {
    if (!card.holder.trim()) return toast.error('Ingresa el nombre del titular');
    const digits = card.number.replace(/\D/g,'');
    if (digits.length < 13) return toast.error('Número de tarjeta inválido');
    if (!card.expiry.includes('/')) return toast.error('Fecha de vencimiento inválida');
    if (card.cvv.replace(/\D/g,'').length < 3) return toast.error('CVV inválido');
    setLoading(true);
    // Simulate processing delay for realism
    await new Promise(r => setTimeout(r, 1800));
    try {
      const d = await apiFetch('/client/subscription/purchase', { method:'POST', body: {
        card_number: card.number.replace(/\D/g,''),
        expiry: card.expiry, cvv: card.cvv, card_holder: card.holder,
      }});
      setTxInfo(d);
      setStep('success');
    } catch(err) {
      toast.error(friendlyError(err) || 'Error procesando el pago');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{position:'fixed',inset:0,zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center',padding:'16px',background:'rgba(0,0,0,0.55)',backdropFilter:'blur(4px)'}}>
      <div style={{background:'#fff',borderRadius:20,maxWidth:480,width:'100%',overflow:'hidden',boxShadow:'0 24px 64px rgba(0,0,0,.22)',animation:'slideUp .3s ease'}}>

        {step === 'plan' && (
          <>
            <div style={{background:'linear-gradient(135deg,#6366F1,#8B5CF6)',padding:'28px 28px 24px',color:'#fff',position:'relative'}}>
              <button onClick={onClose} style={{position:'absolute',top:16,right:16,background:'rgba(255,255,255,.2)',border:'none',borderRadius:'50%',width:32,height:32,color:'#fff',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>
                <span className="mi" style={{fontSize:18}}>close</span>
              </button>
              <div style={{fontSize:'.8rem',fontWeight:700,letterSpacing:2,opacity:.8,marginBottom:6}}>MEMBRESÍA PREMIUM</div>
              <div style={{fontSize:2.2+'rem',fontWeight:900,letterSpacing:-1}}>$6 <span style={{fontSize:'1rem',fontWeight:500,opacity:.85}}>/mes</span></div>
              <div style={{opacity:.9,marginTop:4,fontSize:'.9rem'}}>Accede a todos los perfiles de técnicos verificados</div>
            </div>
            <div style={{padding:'24px 28px'}}>
              <div style={{display:'flex',flexDirection:'column',gap:12,marginBottom:24}}>
                {[
                  ['search','Búsqueda ilimitada de técnicos por especialidad'],
                  ['verified_user','Ver perfiles completos con calificaciones y reseñas'],
                  ['bolt','Contacto directo y propuestas en tiempo real'],
                  ['star','Acceso a técnico premium y oro certificados'],
                  ['shield','Garantía de satisfacción en cada servicio'],
                ].map(([icon, text]) => (
                  <div key={icon} style={{display:'flex',alignItems:'flex-start',gap:12}}>
                    <div style={{background:'#EEF2FF',borderRadius:8,padding:6,flexShrink:0}}>
                      <span className="mi" style={{fontSize:18,color:'#6366F1'}}>{icon}</span>
                    </div>
                    <span style={{fontSize:'.88rem',color:'#374151',lineHeight:1.4,paddingTop:6}}>{text}</span>
                  </div>
                ))}
              </div>
              <div style={{background:'#F0FDF4',border:'1px solid #BBF7D0',borderRadius:10,padding:'10px 14px',fontSize:'.82rem',color:'#166534',marginBottom:20,display:'flex',alignItems:'center',gap:8}}>
                <span className="mi" style={{fontSize:16}}>lock</span>
                Pago seguro simulado · Sin cargos reales
              </div>
              <button onClick={() => setStep('payment')} style={{width:'100%',background:'linear-gradient(135deg,#6366F1,#8B5CF6)',color:'#fff',border:'none',borderRadius:12,padding:'14px',fontWeight:700,fontSize:'1rem',cursor:'pointer'}}>
                Activar membresía — $6/mes
              </button>
              <button onClick={onClose} style={{width:'100%',background:'transparent',border:'none',color:'#6B7280',fontSize:'.85rem',marginTop:10,cursor:'pointer',padding:'6px'}}>No por ahora</button>
            </div>
          </>
        )}

        {step === 'payment' && (
          <>
            <div style={{background:'#1e293b',padding:'20px 24px',display:'flex',alignItems:'center',gap:12,color:'#fff'}}>
              <button onClick={() => setStep('plan')} style={{background:'rgba(255,255,255,.1)',border:'none',borderRadius:'50%',width:32,height:32,color:'#fff',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>
                <span className="mi" style={{fontSize:18}}>arrow_back</span>
              </button>
              <div>
                <div style={{fontWeight:700,fontSize:'.95rem'}}>Método de pago</div>
                <div style={{fontSize:'.78rem',opacity:.7}}>Membresía Premium · $6.00/mes</div>
              </div>
              <div style={{marginLeft:'auto',display:'flex',gap:8,opacity:.6}}>
                <span className="mi">lock</span>
                <span style={{fontSize:'.8rem'}}>Seguro</span>
              </div>
            </div>

            {/* Virtual card preview */}
            <div style={{background:'linear-gradient(135deg,#1e293b,#334155)',margin:'20px 24px 0',borderRadius:16,padding:'20px 22px',color:'#fff',minHeight:130,position:'relative',overflow:'hidden'}}>
              <div style={{position:'absolute',inset:0,opacity:.07,backgroundImage:'radial-gradient(circle at 70% 50%, #6366F1 0%, transparent 60%)'}} />
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:20}}>
                <div style={{fontSize:'.8rem',letterSpacing:2,opacity:.6,fontWeight:700}}>CONFIAWORK PAY</div>
                <div style={{display:'flex',alignItems:'center',gap:6,opacity:.9}}>
                  <span className="mi" style={{fontSize:22,color:cardBrand().color}}>{cardBrand().icon}</span>
                  <span style={{fontSize:'.85rem',fontWeight:700}}>{cardBrand().label}</span>
                </div>
              </div>
              <div style={{letterSpacing:3,fontSize:'1.1rem',fontWeight:600,marginBottom:16,opacity: card.number ? 1 : 0.3}}>
                {(card.number || '•••• •••• •••• ••••').slice(0,19)}
              </div>
              <div style={{display:'flex',gap:24}}>
                <div><div style={{fontSize:'.65rem',opacity:.5,letterSpacing:1}}>TITULAR</div><div style={{fontSize:'.82rem',fontWeight:600}}>{card.holder || '—'}</div></div>
                <div><div style={{fontSize:'.65rem',opacity:.5,letterSpacing:1}}>VENCE</div><div style={{fontSize:'.82rem',fontWeight:600}}>{card.expiry || '—'}</div></div>
              </div>
            </div>

            <div style={{padding:'20px 24px 28px',display:'flex',flexDirection:'column',gap:14}}>
              <div>
                <label style={{fontSize:'.8rem',color:'#374151',fontWeight:600,display:'block',marginBottom:4}}>Nombre del titular</label>
                <input value={card.holder} onChange={e=>setCard(c=>({...c,holder:e.target.value}))} placeholder="Ej: Juan Carlos López" style={{width:'100%',border:'1.5px solid #D1D5DB',borderRadius:10,padding:'10px 12px',fontSize:'.9rem',outline:'none',boxSizing:'border-box'}} />
              </div>
              <div>
                <label style={{fontSize:'.8rem',color:'#374151',fontWeight:600,display:'block',marginBottom:4}}>Número de tarjeta</label>
                <input value={card.number} onChange={e=>setCard(c=>({...c,number:fmtCard(e.target.value)}))} placeholder="1234 5678 9012 3456" maxLength={19} style={{width:'100%',border:'1.5px solid #D1D5DB',borderRadius:10,padding:'10px 12px',fontSize:'.9rem',letterSpacing:2,outline:'none',boxSizing:'border-box'}} />
              </div>
              <div style={{display:'flex',gap:12}}>
                <div style={{flex:1}}>
                  <label style={{fontSize:'.8rem',color:'#374151',fontWeight:600,display:'block',marginBottom:4}}>Vencimiento</label>
                  <input value={card.expiry} onChange={e=>setCard(c=>({...c,expiry:fmtExp(e.target.value)}))} placeholder="MM/AA" maxLength={5} style={{width:'100%',border:'1.5px solid #D1D5DB',borderRadius:10,padding:'10px 12px',fontSize:'.9rem',outline:'none',boxSizing:'border-box'}} />
                </div>
                <div style={{flex:1}}>
                  <label style={{fontSize:'.8rem',color:'#374151',fontWeight:600,display:'block',marginBottom:4}}>CVV</label>
                  <input value={card.cvv} onChange={e=>setCard(c=>({...c,cvv:e.target.value.replace(/\D/g,'').slice(0,4)}))} placeholder="123" maxLength={4} type="password" style={{width:'100%',border:'1.5px solid #D1D5DB',borderRadius:10,padding:'10px 12px',fontSize:'.9rem',outline:'none',boxSizing:'border-box'}} />
                </div>
              </div>
              <button onClick={submitPayment} disabled={loading} style={{width:'100%',background:loading?'#94A3B8':'linear-gradient(135deg,#6366F1,#8B5CF6)',color:'#fff',border:'none',borderRadius:12,padding:'14px',fontWeight:700,fontSize:'1rem',cursor:loading?'not-allowed':'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:8,marginTop:4,transition:'all .2s'}}>
                {loading ? <><span className="mi" style={{animation:'spin 1s linear infinite',fontSize:20}}>refresh</span>Procesando pago...</> : <><span className="mi">payment</span>Pagar $6.00</>}
              </button>
              <div style={{textAlign:'center',fontSize:'.78rem',color:'#9CA3AF'}}>🔒 Pago simulado · No se realizará ningún cargo real</div>
            </div>
          </>
        )}

        {step === 'success' && (
          <div style={{padding:'40px 32px',textAlign:'center'}}>
            <div style={{width:72,height:72,borderRadius:'50%',background:'linear-gradient(135deg,#10B981,#059669)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 20px',boxShadow:'0 8px 24px rgba(16,185,129,.3)'}}>
              <span className="mi" style={{fontSize:36,color:'#fff'}}>check_circle</span>
            </div>
            <div style={{fontSize:'1.3rem',fontWeight:800,color:'#1e293b',marginBottom:8}}>¡Membresía activada!</div>
            <div style={{color:'#6B7280',marginBottom:20,lineHeight:1.6}}>Tu membresía Premium está activa. Ya puedes buscar y contactar técnicos verificados.</div>
            {txInfo && (
              <div style={{background:'#F8FAFC',borderRadius:12,padding:'14px 16px',marginBottom:20,textAlign:'left'}}>
                <div style={{display:'flex',justifyContent:'space-between',marginBottom:6}}><span style={{color:'#6B7280',fontSize:'.82rem'}}>Tarjeta</span><span style={{fontWeight:600,fontSize:'.82rem'}}>{txInfo.card_brand} ••••{txInfo.card_last4}</span></div>
                <div style={{display:'flex',justifyContent:'space-between',marginBottom:6}}><span style={{color:'#6B7280',fontSize:'.82rem'}}>Monto</span><span style={{fontWeight:600,fontSize:'.82rem'}}>$6.00 USD</span></div>
                <div style={{display:'flex',justifyContent:'space-between'}}><span style={{color:'#6B7280',fontSize:'.82rem'}}>Válida hasta</span><span style={{fontWeight:600,fontSize:'.82rem'}}>{txInfo.expires_at ? new Date(txInfo.expires_at).toLocaleDateString('es-SV',{day:'2-digit',month:'long',year:'numeric'}) : '—'}</span></div>
              </div>
            )}
            <button onClick={() => { onSuccess(); onClose(); }} style={{width:'100%',background:'linear-gradient(135deg,#6366F1,#8B5CF6)',color:'#fff',border:'none',borderRadius:12,padding:'14px',fontWeight:700,fontSize:'1rem',cursor:'pointer'}}>
              <span className="mi">search</span> Buscar técnicos ahora
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   CLIENT DASHBOARD — AI-FIRST EXPERIENCE
   ═══════════════════════════════════════════════════════════ */
function ClientDashboard({ setTab, openChat }) {
  const { user } = useAuth();
  const toast = useToast();
  const [dashData, setDashData] = useState(null);
  const [sub, setSub] = useState(null);           // null = loading; { active } = loaded
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [techs, setTechs] = useState([]);
  const [searched, setSearched] = useState(false);
  const [showSubModal, setShowSubModal] = useState(false);
  const [selTech, setSelTech] = useState(null);
  const [categories, setCategories] = useState([]);

  useEffect(() => {
    apiFetch('/client/dashboard').then(d => setDashData(d.data || null)).catch(() => {});
    apiFetch('/client/subscription').then(d => setSub(d.data || { active: false })).catch(() => setSub({ active: false }));
    apiFetch('/catalog/categories').then(d => setCategories(d.data || [])).catch(() => {});
  }, []);

  const handleSearch = async (q) => {
    if (!q.trim()) return;
    if (!sub?.active) { setShowSubModal(true); return; }
    setSearching(true);
    setSearched(true);
    try {
      // Try AI category match for smarter search
      const aiMatch = aiMatchService(q, categories);
      if (!aiMatch) {
        // Register missed search silently
        apiFetch('/search/missed', { method: 'POST', body: { query: q } }).catch(() => {});
        toast.info('¡Estamos trabajando para tener ese servicio pronto! 🛠️ Mientras tanto, prueba buscar: "plomero", "electricista" o "limpieza".');
        setSearching(false);
        return;
      }
      const params = new URLSearchParams({ q });
      params.set('category_id', aiMatch.cat.id);
      const d = await apiFetch(`/catalog/technicians?${params}`);
      setTechs(d.data || []);
    } catch { toast.error('Error al buscar técnicos'); }
    finally { setSearching(false); }
  };

  const handleSubscribed = () => {
    apiFetch('/client/subscription').then(d => setSub(d.data || { active: false })).catch(() => {});
  };

  if (selTech) return <TechProfileDetail tech={selTech} onBack={() => setSelTech(null)} onOrder={() => { setTab('new-order'); }} />;

  const firstName = user?.full_name?.split(' ')[0] || 'Bienvenido';
  const recentOrders = dashData?.recentOrders || [];

  const HINTS = ['Necesito un plomero urgente','Busco electricista','Quiero pintar mi sala','Niñera de confianza','Limpieza del hogar','Cerrajero'];

  return (
    <div style={{maxWidth:800,margin:'0 auto'}}>
      {showSubModal && <SubscriptionModal onClose={() => setShowSubModal(false)} onSuccess={handleSubscribed} />}

      {/* ── Hero Search ─────────────────────────────────────────────────── */}
      <div style={{background:'linear-gradient(135deg,#4F46E5 0%,#7C3AED 50%,#6366F1 100%)',borderRadius:20,padding:'32px 28px',marginBottom:24,position:'relative',overflow:'hidden'}}>
        <div style={{position:'absolute',top:-40,right:-40,width:200,height:200,background:'rgba(255,255,255,.06)',borderRadius:'50%'}} />
        <div style={{position:'absolute',bottom:-60,left:-20,width:150,height:150,background:'rgba(255,255,255,.04)',borderRadius:'50%'}} />
        <div style={{position:'relative'}}>
          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4}}>
            <span className="mi" style={{color:'#FCD34D',fontSize:22}}>auto_awesome</span>
            <span style={{color:'rgba(255,255,255,.8)',fontSize:'.82rem',fontWeight:600,letterSpacing:1}}>ASISTENTE IA</span>
          </div>
          <h2 style={{color:'#fff',margin:'0 0 6px',fontSize:'1.5rem',fontWeight:800}}>Hola, {firstName}! ¿Qué necesitas?</h2>
          <p style={{color:'rgba(255,255,255,.75)',margin:'0 0 20px',fontSize:'.9rem'}}>Describe el servicio y te mostramos los mejores técnicos disponibles</p>
          <div style={{display:'flex',gap:10,marginBottom:14}}>
            <div style={{position:'relative',flex:1}}>
              <input
                value={query} onChange={e => setQuery(e.target.value)}
                onKeyDown={e => e.key==='Enter' && handleSearch(query)}
                placeholder='Ej: "Plomero para fuga de agua", "Electricista urgente"...'
                style={{width:'100%',borderRadius:12,border:'none',padding:'13px 40px 13px 16px',fontSize:'.92rem',outline:'none',boxShadow:'0 2px 8px rgba(0,0,0,.15)',color:'#1e293b',boxSizing:'border-box'}}
              />
              {query && (
                <button onClick={() => { setQuery(''); setTechs([]); setSearched(false); }}
                  style={{position:'absolute',right:10,top:'50%',transform:'translateY(-50%)',background:'none',border:'none',cursor:'pointer',color:'#9ca3af',display:'flex',alignItems:'center',padding:4}}>
                  <span className="mi" style={{fontSize:18}}>close</span>
                </button>
              )}
            </div>
            <button onClick={() => handleSearch(query)} disabled={searching || !query.trim()}
              style={{background:'#FCD34D',color:'#1e293b',border:'none',borderRadius:12,padding:'13px 20px',fontWeight:800,fontSize:'.9rem',cursor:'pointer',flexShrink:0,display:'flex',alignItems:'center',gap:6,opacity:(!query.trim()||searching)?0.7:1,transition:'opacity .2s'}}>
              {searching ? <span className="mi" style={{animation:'spin 1s linear infinite',fontSize:18}}>refresh</span> : <span className="mi" style={{fontSize:18}}>search</span>}
              {searching ? 'Buscando...' : 'Buscar'}
            </button>
          </div>
          <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
            {HINTS.map(h => (
              <button key={h} onClick={() => { setQuery(h); handleSearch(h); }}
                style={{background:'rgba(255,255,255,.15)',border:'1px solid rgba(255,255,255,.3)',borderRadius:20,padding:'5px 12px',fontSize:'.78rem',color:'#fff',cursor:'pointer',fontWeight:500,backdropFilter:'blur(4px)',transition:'background .15s'}}>
                {h}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Membership Banner ───────────────────────────────────────────── */}
      {sub !== null && (
        <div style={{
          background: sub.active
            ? 'linear-gradient(135deg,#F0FDF4,#DCFCE7)'
            : 'linear-gradient(135deg,#FFF7ED,#FEF3C7)',
          border: `1.5px solid ${sub.active ? '#86EFAC' : '#FCD34D'}`,
          borderRadius:16, padding:'14px 18px', marginBottom:24,
          display:'flex', alignItems:'center', gap:14,
        }}>
          <div style={{
            background: sub.active ? '#10B981' : '#F59E0B',
            borderRadius:'50%', width:40, height:40, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
          }}>
            <span className="mi" style={{color:'#fff',fontSize:20}}>{sub.active ? 'workspace_premium' : 'lock'}</span>
          </div>
          <div style={{flex:1}}>
            {sub.active ? (
              <>
                <div style={{fontWeight:700,color:'#065F46',fontSize:'.9rem'}}>✓ Membresía Premium activa</div>
                <div style={{color:'#047857',fontSize:'.8rem'}}>
                  Válida hasta {sub.expires_at ? new Date(sub.expires_at).toLocaleDateString('es-SV',{day:'2-digit',month:'long'}) : '—'} · {sub.days_remaining} días restantes · {sub.card_brand} ••••{sub.card_last4}
                </div>
              </>
            ) : (
              <>
                <div style={{fontWeight:700,color:'#92400E',fontSize:'.9rem'}}>Membresía requerida para ver perfiles</div>
                <div style={{color:'#B45309',fontSize:'.8rem'}}>Activa tu plan por $6/mes y accede a todos los técnicos verificados</div>
              </>
            )}
          </div>
          {!sub.active && (
            <button onClick={() => setShowSubModal(true)} style={{background:'linear-gradient(135deg,#F59E0B,#D97706)',color:'#fff',border:'none',borderRadius:10,padding:'9px 16px',fontWeight:700,fontSize:'.85rem',cursor:'pointer',flexShrink:0,whiteSpace:'nowrap'}}>
              <span className="mi" style={{fontSize:14}}>workspace_premium</span> Activar $6
            </button>
          )}
        </div>
      )}

      {/* ── Search Results ──────────────────────────────────────────────── */}
      {searched && (
        <div style={{marginBottom:24}}>
          <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:16}}>
            <span className="mi" style={{color:'#6366F1'}}>group</span>
            <span style={{fontWeight:700,fontSize:'1rem',color:'#1e293b'}}>
              {searching ? 'Buscando técnicos...' : `${techs.length} técnico${techs.length!==1?'s':''} encontrado${techs.length!==1?'s':''}`}
            </span>
            {!searching && techs.length > 0 && <span style={{fontSize:'.8rem',color:'#6B7280'}}>para "{query}"</span>}
          </div>
          {searching ? (
            <div style={{display:'flex',justifyContent:'center',padding:'40px'}}><Spinner /></div>
          ) : techs.length === 0 ? (
            <EmptyState icon="search_off" title="Sin resultados" desc="Intenta con otras palabras, ej: plomero, electricista, limpieza" />
          ) : (
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(240px,1fr))',gap:16}}>
              {techs.map(t => <TechSmartCard key={t.id} tech={t} onView={() => setSelTech(t)} onOrder={() => setTab('new-order')} onChat={openChat} />)}
            </div>
          )}
        </div>
      )}

      {/* ── Quick Actions ───────────────────────────────────────────────── */}
      {!searched && (
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(180px,1fr))',gap:14,marginBottom:24}}>
          {[
            { icon:'add_circle', label:'Nueva orden', sub:'Publica lo que necesitas', color:'#6366F1', bg:'#EEF2FF', action:() => setTab('new-order') },
            { icon:'list_alt', label:'Mis órdenes', sub:`${dashData?.totalOrders||0} en total`, color:'#0EA5E9', bg:'#F0F9FF', action:() => setTab('my-orders') },
            { icon:'person_search', label:'Explorar técnicos', sub:'Ver todos los perfiles', color:'#10B981', bg:'#F0FDF4', action:() => sub?.active ? setTab('explore-techs') : setShowSubModal(true) },
            { icon:'location_on', label:'Mis direcciones', sub:'Gestiona direcciones', color:'#F59E0B', bg:'#FFFBEB', action:() => setTab('addresses') },
          ].map(a => (
            <button key={a.label} onClick={a.action} style={{background:a.bg,border:`1.5px solid ${a.color}22`,borderRadius:16,padding:'18px 16px',cursor:'pointer',textAlign:'left',transition:'transform .15s,box-shadow .15s',display:'flex',flexDirection:'column',gap:8}}>
              <div style={{background:a.color,borderRadius:10,width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}>
                <span className="mi" style={{color:'#fff',fontSize:20}}>{a.icon}</span>
              </div>
              <div>
                <div style={{fontWeight:700,color:'#1e293b',fontSize:'.9rem'}}>{a.label}</div>
                <div style={{color:'#6B7280',fontSize:'.78rem'}}>{a.sub}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* ── Recent Orders ───────────────────────────────────────────────── */}
      {recentOrders.length > 0 && (
        <div className="card">
          <div className="card-header" style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <span className="fw-600">Órdenes recientes</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setTab('my-orders')}>Ver todas</button>
          </div>
          <div style={{overflowX:'auto'}}>
            <table className="data-table">
              <thead><tr><th>#</th><th>Servicio</th><th>Estado</th><th>Fecha</th></tr></thead>
              <tbody>
                {recentOrders.map(o => (
                  <tr key={o.id}>
                    <td style={{color:'var(--gray)',fontSize:'.8rem'}}>#{o.id}</td>
                    <td>{o.service_name || o.title}</td>
                    <td><StatusBadge status={o.status} /></td>
                    <td>{fmtDate(o.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* Tech card in dashboard search results */
/* ═══════════════════════════════════════════════════════════
   REAL-TIME CHAT WINDOW
   ═══════════════════════════════════════════════════════════ */
function ChatWindow({ chatWith, onClose, globalWsRef, onSetMsgCb }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [peerOnline, setPeerOnline] = useState(false);
  const [botTyping, setBotTyping] = useState(false);
  const botTypingTimerRef = useRef(null);
  const bottomRef = useRef(null);
  const myId = user?.id;

  const showBotTyping = () => {
    clearTimeout(botTypingTimerRef.current);
    setBotTyping(true);
    // Auto-clear after 6 seconds if no bot reply arrives
    botTypingTimerRef.current = setTimeout(() => setBotTyping(false), 6000);
  };

  // Register incoming-message handler with the global WS (owned by AppShell)
  useEffect(() => {
    onSetMsgCb?.((data) => {
      if (data.type !== 'chat') return;
      const peer = data.from === myId ? data.to : data.from;
      if (peer === chatWith.userId || data.from === chatWith.userId || data.isBot) {
        clearTimeout(botTypingTimerRef.current);
        setBotTyping(false);
        setMessages(prev => {
          if (prev.some(m => m.key === data.id)) return prev;
          return [...prev, { key: data.id, from: data.from, text: data.text, ts: data.ts, isBot: !!data.isBot }];
        });
        if (data.from === chatWith.userId && !data.isBot) setPeerOnline(true);
      }
    });
    return () => onSetMsgCb?.(null);
  }, [chatWith.userId, myId]);

  // Load history + online status
  useEffect(() => {
    setLoading(true);
    setMessages([]);
    setBotTyping(false);
    Promise.all([
      apiFetch(`/chat/${chatWith.userId}`),
      apiFetch(`/users/${chatWith.userId}/online`).catch(() => ({ online: false })),
    ]).then(([d, onlineData]) => {
      setMessages((d.messages || []).map(m => ({
        key: m.id, from: m.sender_id, text: m.message, ts: m.created_at,
      })));
      setPeerOnline(!!onlineData.online);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [chatWith.userId]);

  // Poll online status every 8 seconds so the indicator stays accurate
  useEffect(() => {
    const check = () =>
      apiFetch(`/users/${chatWith.userId}/online`)
        .then(d => setPeerOnline(!!d.online))
        .catch(() => {});
    const iv = setInterval(check, 8000);
    return () => clearInterval(iv);
  }, [chatWith.userId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, botTyping]);

  const send = () => {
    const msg = text.trim();
    if (!msg) return;
    setText('');
    const sock = globalWsRef?.current;
    if (sock?.readyState === 1) {
      sock.send(JSON.stringify({ type: 'chat', to: chatWith.userId, text: msg }));
      // Show bot typing indicator only when peer is offline
      if (!peerOnline) setTimeout(showBotTyping, 600);
    } else {
      apiFetch(`/chat/${chatWith.userId}`, { method: 'POST', body: { text: msg } })
        .then(d => {
          setMessages(prev => [...prev, { key: d.message.id, from: myId, text: msg, ts: d.message.ts }]);
          if (!peerOnline) setTimeout(showBotTyping, 600);
        }).catch(() => {});
    }
  };

  const firstName = chatWith.name?.split(' ')[0] || 'el técnico';

  return (
    <div className="chat-window">
      <div className="chat-header">
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          <div className="chat-avatar" style={{position:'relative'}}>
            {chatWith.avatar
              ? <img src={chatWith.avatar} alt="" style={{width:'100%',height:'100%',borderRadius:'50%',objectFit:'cover'}} />
              : <span style={{fontWeight:800,fontSize:'1.1rem'}}>{(chatWith.name||'T')[0]}</span>}
            {/* Online indicator dot */}
            <span style={{position:'absolute',bottom:0,right:0,width:11,height:11,borderRadius:'50%',
              background: peerOnline ? '#10B981' : '#9CA3AF',
              border:'2px solid #6366F1',boxSizing:'border-box'}} />
          </div>
          <div>
            <div style={{ fontWeight:700, fontSize:'.9rem', color:'#fff' }}>{chatWith.name}</div>
            <div style={{ fontSize:'.72rem', color: peerOnline ? '#A7F3D0' : 'rgba(255,255,255,.6)' }}>
              {peerOnline ? '● En línea' : '● Desconectado'}
            </div>
          </div>
        </div>
        <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'rgba(255,255,255,.8)', display:'flex', alignItems:'center', padding:4, borderRadius:6 }}>
          <span className="mi" style={{fontSize:20}}>close</span>
        </button>
      </div>

      <div className="chat-messages">
        {loading
          ? <div style={{ display:'flex', justifyContent:'center', padding:24 }}><Spinner /></div>
          : messages.length === 0
            ? <div style={{ textAlign:'center', color:'#9CA3AF', padding:'32px 16px', fontSize:'.82rem' }}>
                <span className="mi" style={{fontSize:32,display:'block',marginBottom:8,color:'#C7D2FE'}}>chat_bubble</span>
                Inicia la conversación con {firstName}
              </div>
            : messages.map((m, i) => {
                if (m.isBot || m.from === 0) {
                  return (
                    <div key={m.key || i} style={{display:'flex',gap:8,alignItems:'flex-start',margin:'8px 0',maxWidth:'88%'}}>
                      <div style={{width:28,height:28,borderRadius:'50%',background:'linear-gradient(135deg,#6366F1,#8B5CF6)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,marginTop:2}}>
                        <span className="mi" style={{fontSize:14,color:'#fff'}}>smart_toy</span>
                      </div>
                      <div>
                        <div style={{fontSize:'.68rem',color:'#8B5CF6',fontWeight:700,marginBottom:3}}>Asistente ConfiaWork</div>
                        <div style={{background:'linear-gradient(135deg,#EEF2FF,#F5F3FF)',border:'1px solid #C7D2FE',borderRadius:'4px 14px 14px 14px',padding:'9px 13px',fontSize:'.84rem',color:'#3730A3',lineHeight:1.5}}>
                          {m.text}
                        </div>
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={m.key || i} className={m.from === myId ? 'chat-bubble chat-bubble-sent' : 'chat-bubble chat-bubble-recv'}>
                    {m.text}
                  </div>
                );
              })
        }
        {/* Bot typing indicator */}
        {botTyping && (
          <div style={{display:'flex',gap:8,alignItems:'flex-start',margin:'8px 0'}}>
            <div style={{width:28,height:28,borderRadius:'50%',background:'linear-gradient(135deg,#6366F1,#8B5CF6)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,marginTop:2}}>
              <span className="mi" style={{fontSize:14,color:'#fff'}}>smart_toy</span>
            </div>
            <div>
              <div style={{fontSize:'.68rem',color:'#8B5CF6',fontWeight:700,marginBottom:3}}>Asistente ConfiaWork</div>
              <div style={{background:'#EEF2FF',border:'1px solid #C7D2FE',borderRadius:'4px 14px 14px 14px',padding:'10px 14px',display:'flex',gap:4,alignItems:'center'}}>
                {[0,1,2].map(i => (
                  <span key={i} style={{width:6,height:6,borderRadius:'50%',background:'#8B5CF6',display:'inline-block',animation:`bounce 1.2s ease-in-out ${i*0.2}s infinite`}} />
                ))}
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="chat-input-bar">
        <input
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={`Mensaje a ${firstName}...`}
          style={{ flex:1, border:'1.5px solid #E2E8F0', borderRadius:10, padding:'9px 12px', fontSize:'.87rem', outline:'none', color:'#1e293b' }}
        />
        <button onClick={send} disabled={!text.trim()} style={{ background: text.trim() ? '#6366F1' : '#C7D2FE', border:'none', borderRadius:10, padding:'9px 13px', cursor: text.trim() ? 'pointer' : 'default', color:'#fff', display:'flex', alignItems:'center', transition:'background .15s' }}>
          <span className="mi">send</span>
        </button>
      </div>
    </div>
  );
}

function TechSmartCard({ tech, onView, onOrder, onChat }) {
  const stars = Math.round(tech.average_rating || 0);
  return (
    <div style={{background:'#fff',border:'1.5px solid #E2E8F0',borderRadius:16,overflow:'hidden',transition:'transform .15s,box-shadow .15s',cursor:'pointer'}} onClick={onView}>
      <div style={{background:'linear-gradient(135deg,#4F46E5,#7C3AED)',height:60,position:'relative'}}>
        <div style={{position:'absolute',bottom:-24,left:16,width:48,height:48,borderRadius:'50%',background:'#fff',border:'3px solid #fff',display:'flex',alignItems:'center',justifyContent:'center',boxShadow:'0 2px 8px rgba(0,0,0,.12)'}}>
          {tech.profile_image_url
            ? <img src={tech.profile_image_url} alt="" style={{width:'100%',height:'100%',borderRadius:'50%',objectFit:'cover'}} />
            : <span style={{fontWeight:800,fontSize:'1.1rem',color:'#6366F1'}}>{(tech.full_name||'T')[0]}</span>}
        </div>
        {tech.availability_status === 'disponible' && (
          <div style={{position:'absolute',top:8,right:10,background:'#10B981',borderRadius:20,padding:'2px 8px',fontSize:'.7rem',color:'#fff',fontWeight:700}}>Disponible</div>
        )}
      </div>
      <div style={{padding:'30px 14px 14px'}}>
        <div style={{fontWeight:700,color:'#1e293b',fontSize:'.9rem',marginBottom:2}}>{tech.full_name}</div>
        <div style={{fontSize:'.75rem',color:'#6B7280',marginBottom:8}}>{tech.specialties_names || tech.bio?.slice(0,50) || 'Técnico verificado'}</div>
        <div style={{display:'flex',alignItems:'center',gap:6,marginBottom:10}}>
          <div style={{display:'flex',gap:1}}>
            {[1,2,3,4,5].map(i => <span key={i} className="mi" style={{fontSize:12,color:i<=stars?'#F59E0B':'#D1D5DB'}}>star</span>)}
          </div>
          <span style={{fontSize:'.78rem',color:'#374151',fontWeight:600}}>{Number(tech.average_rating||0).toFixed(1)}</span>
          <span style={{fontSize:'.72rem',color:'#9CA3AF'}}>({tech.rating_count||0})</span>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:12}}>
          <div style={{fontSize:'.75rem',color:'#6B7280',display:'flex',alignItems:'center',gap:3}}>
            <span className="mi" style={{fontSize:13}}>check_circle</span>{tech.completed_orders||0} trabajos
          </div>
          {tech.city && <div style={{fontSize:'.72rem',color:'#9CA3AF',display:'flex',alignItems:'center',gap:3}}>
            <span className="mi" style={{fontSize:13}}>location_on</span>{tech.city}
          </div>}
        </div>
        <div style={{display:'flex',gap:6}}>
          <button onClick={e=>{e.stopPropagation();onView();}} style={{flex:1,border:'1.5px solid #6366F1',background:'transparent',color:'#6366F1',borderRadius:8,padding:'7px',fontSize:'.8rem',fontWeight:600,cursor:'pointer'}}>Ver perfil</button>
          {onChat && tech.user_id && (
            <button onClick={e=>{e.stopPropagation();onChat(tech);}} style={{border:'none',background:'#10B981',color:'#fff',borderRadius:8,padding:'7px 10px',fontSize:'.8rem',fontWeight:600,cursor:'pointer',display:'flex',alignItems:'center',gap:3}} title="Chat en tiempo real">
              <span className="mi" style={{fontSize:15}}>chat</span>
            </button>
          )}
          <button onClick={e=>{e.stopPropagation();onOrder();}} style={{flex:1,border:'none',background:'#6366F1',color:'#fff',borderRadius:8,padding:'7px',fontSize:'.8rem',fontWeight:600,cursor:'pointer'}}>Contratar</button>
        </div>
      </div>
    </div>
  );
}

function TechProfileDetail({ tech: initTech, onBack, onOrder }) {
  const [tech, setTech] = useState(initTech);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    apiFetch(`/technicians/${initTech.id}`)
      .then(d => setTech(t => ({ ...t, ...(d.data || d.technician || {}) })))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [initTech.id]);

  const stars = Math.round(tech.average_rating || 0);
  const services = tech.services || [];
  const ratings  = tech.ratings  || [];

  return (
    <div>
      <button className="btn btn-ghost btn-sm" onClick={onBack} style={{marginBottom:16}}>
        <span className="mi">arrow_back</span>Volver
      </button>

      {/* ── Hero banner ─────────────────────────────────────────────── */}
      <div style={{background:'linear-gradient(135deg,#4F46E5,#7C3AED)',borderRadius:20,padding:'28px',marginBottom:20,color:'#fff'}}>
        <div style={{display:'flex',alignItems:'flex-start',gap:20,flexWrap:'wrap'}}>
          <div style={{width:80,height:80,borderRadius:'50%',background:'rgba(255,255,255,.2)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,fontSize:'2rem',fontWeight:800,overflow:'hidden'}}>
            {tech.profile_image_url
              ? <img src={tech.profile_image_url} alt="" style={{width:'100%',height:'100%',objectFit:'cover'}} />
              : (tech.full_name||'T')[0]}
          </div>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:'1.25rem',fontWeight:800,marginBottom:4}}>{tech.full_name}</div>
            {tech.kyc_status === 'approved' && (
              <div style={{display:'inline-flex',alignItems:'center',gap:4,background:'rgba(255,255,255,.2)',borderRadius:20,padding:'3px 10px',fontSize:'.78rem',marginBottom:10}}>
                <span className="mi" style={{fontSize:14}}>verified</span>Técnico verificado KYC
              </div>
            )}
            <div style={{display:'flex',flexWrap:'wrap',gap:16,marginBottom:8}}>
              <div style={{display:'flex',alignItems:'center',gap:4}}>
                {[1,2,3,4,5].map(i => <span key={i} className="mi" style={{fontSize:15,color:i<=stars?'#FCD34D':'rgba(255,255,255,.3)'}}>star</span>)}
                <span style={{fontWeight:700}}>{Number(tech.average_rating||0).toFixed(1)}</span>
                <span style={{opacity:.7,fontSize:'.85rem'}}>({tech.rating_count||0} reseñas)</span>
              </div>
              <div style={{display:'flex',alignItems:'center',gap:4,opacity:.9}}>
                <span className="mi" style={{fontSize:15}}>check_circle</span>{tech.completed_orders||0} trabajos
              </div>
              {tech.city && (
                <div style={{display:'flex',alignItems:'center',gap:4,opacity:.9}}>
                  <span className="mi" style={{fontSize:15}}>location_on</span>{tech.city}
                  {tech.department ? `, ${tech.department}` : ''}
                </div>
              )}
            </div>
            <div style={{display:'flex',gap:10,flexWrap:'wrap',marginTop:4}}>
              <div style={{display:'inline-flex',alignItems:'center',gap:5,background:'rgba(255,255,255,.15)',borderRadius:20,padding:'4px 12px',fontSize:'.8rem'}}>
                <span className="mi" style={{fontSize:14}}>workspace_premium</span>
                Nivel: {tech.membership_level || 'básico'}
              </div>
              <div style={{display:'inline-flex',alignItems:'center',gap:5,background: tech.availability_status==='disponible'?'rgba(16,185,129,.3)':'rgba(245,158,11,.3)',borderRadius:20,padding:'4px 12px',fontSize:'.8rem'}}>
                <span className="mi" style={{fontSize:14}}>circle</span>
                {tech.availability_status || 'No disponible'}
              </div>
            </div>
          </div>
          <button onClick={onOrder} style={{background:'#FCD34D',color:'#1e293b',border:'none',borderRadius:12,padding:'12px 22px',fontWeight:800,cursor:'pointer',fontSize:'.95rem',flexShrink:0,display:'flex',alignItems:'center',gap:6}}>
            <span className="mi">add_circle</span>Solicitar servicio
          </button>
        </div>
      </div>

      {loading && <div style={{textAlign:'center',padding:20}}><Spinner /></div>}

      {/* ── Bio ─────────────────────────────────────────────────────── */}
      {tech.bio && (
        <div className="card" style={{marginBottom:16}}>
          <div className="card-header" style={{display:'flex',alignItems:'center',gap:8}}>
            <span className="mi" style={{color:'#6366F1'}}>person</span>
            <span className="fw-600">Sobre mí</span>
          </div>
          <div className="card-body" style={{color:'#374151',lineHeight:1.8}}>{tech.bio}</div>
        </div>
      )}

      {/* ── Services ────────────────────────────────────────────────── */}
      {services.length > 0 && (
        <div className="card" style={{marginBottom:16}}>
          <div className="card-header" style={{display:'flex',alignItems:'center',gap:8}}>
            <span className="mi" style={{color:'#6366F1'}}>build</span>
            <span className="fw-600">Servicios que ofrece</span>
            <span style={{marginLeft:'auto',background:'#EEF2FF',color:'#6366F1',borderRadius:20,padding:'2px 10px',fontSize:'.75rem',fontWeight:700}}>{services.length}</span>
          </div>
          <div className="card-body" style={{display:'flex',flexDirection:'column',gap:10}}>
            {services.map((s, i) => (
              <div key={i} style={{display:'flex',alignItems:'flex-start',gap:12,padding:'10px 12px',background:'#F8FAFC',borderRadius:10,border:'1px solid #E2E8F0'}}>
                <div style={{background:'#EEF2FF',borderRadius:8,padding:8,flexShrink:0}}>
                  <span className="mi" style={{fontSize:18,color:'#6366F1'}}>build_circle</span>
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontWeight:700,color:'#1e293b',fontSize:'.9rem'}}>{s.name}</div>
                  {s.category_name && <div style={{fontSize:'.75rem',color:'#6366F1',fontWeight:600,marginBottom:2}}>{s.category_name}</div>}
                  {s.description && <div style={{fontSize:'.82rem',color:'#6B7280',lineHeight:1.5}}>{s.description}</div>}
                </div>
                {(s.min_price || s.max_price) && (
                  <div style={{flexShrink:0,textAlign:'right'}}>
                    <div style={{fontWeight:700,color:'#10B981',fontSize:'.9rem'}}>
                      {s.min_price && s.max_price ? `$${s.min_price}–$${s.max_price}` : s.min_price ? `Desde $${s.min_price}` : `Hasta $${s.max_price}`}
                    </div>
                    {s.unit && <div style={{fontSize:'.72rem',color:'#9CA3AF'}}>/{s.unit}</div>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Reviews ─────────────────────────────────────────────────── */}
      <div className="card" style={{marginBottom:16}}>
        <div className="card-header" style={{display:'flex',alignItems:'center',gap:8}}>
          <span className="mi" style={{color:'#F59E0B'}}>star</span>
          <span className="fw-600">Reseñas de clientes</span>
          {ratings.length > 0 && <span style={{marginLeft:'auto',background:'#FEF3C7',color:'#92400E',borderRadius:20,padding:'2px 10px',fontSize:'.75rem',fontWeight:700}}>{ratings.length}</span>}
        </div>
        <div className="card-body">
          {ratings.length === 0 ? (
            <div style={{textAlign:'center',color:'#9CA3AF',padding:'16px 0',fontSize:'.88rem'}}>
              <span className="mi" style={{fontSize:28,display:'block',marginBottom:6}}>rate_review</span>
              Sin reseñas todavía
            </div>
          ) : (
            <div style={{display:'flex',flexDirection:'column',gap:12}}>
              {ratings.map((r, i) => (
                <div key={i} style={{padding:'12px 14px',background:'#FAFAFA',borderRadius:10,border:'1px solid #E2E8F0'}}>
                  <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:6}}>
                    <div style={{width:32,height:32,borderRadius:'50%',background:'linear-gradient(135deg,#6366F1,#8B5CF6)',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',fontWeight:700,fontSize:'.85rem',flexShrink:0}}>
                      {(r.client_name||'C')[0]}
                    </div>
                    <div style={{flex:1}}>
                      <div style={{fontWeight:600,fontSize:'.85rem',color:'#1e293b'}}>{r.client_name || 'Cliente'}</div>
                      <div style={{fontSize:'.72rem',color:'#9CA3AF'}}>{r.created_at ? new Date(r.created_at).toLocaleDateString('es-SV',{day:'2-digit',month:'short',year:'numeric'}) : ''}</div>
                    </div>
                    <div style={{display:'flex',gap:1}}>
                      {[1,2,3,4,5].map(s => <span key={s} className="mi" style={{fontSize:13,color:s<=r.rating?'#F59E0B':'#D1D5DB'}}>star</span>)}
                    </div>
                  </div>
                  {r.comment && <div style={{fontSize:'.85rem',color:'#374151',lineHeight:1.6,paddingLeft:40}}>{r.comment}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   CLIENT: NEW ORDER
   ═══════════════════════════════════════════════════════════ */
/* ── AI Service Matcher ──────────────────────────────────────
   Maps natural language → category + title + description
   No external API needed — runs instantly client-side
   ──────────────────────────────────────────────────────────── */
const AI_RULES = [
  { keys:['plomer','caño','cañería','fuga','tubería','grifo','llave de agua','inodoro','baño tapado','destape','desagüe','pila','cisterna'],
    cat:'Plomería', title:'Servicio de plomería', desc:'Requiere atención de plomero profesional.' },
  { keys:['electric','corto','tomacorriente','enchufe','breaker','panel','luz','alumbrado','lámpara','foco','instalación eléctrica','cableado'],
    cat:'Electricidad', title:'Servicio eléctrico', desc:'Requiere electricista certificado.' },
  { keys:['aire acondicionado','ac','hvac','clima','frío','calor','ventilación','split','minisplit','compresor','refrigeración'],
    cat:'HVAC / Clima', title:'Mantenimiento de aire acondicionado', desc:'Servicio de climatización.' },
  { keys:['carpinter','mueble','puerta','ventana','armario','closet','madera','estante','mesón','escritorio','reparar puerta','bisagra'],
    cat:'Carpintería', title:'Servicio de carpintería', desc:'Trabajo de carpintería requerido.' },
  { keys:['pintur','pintar','pared','fachada','estuco','barniz','laca','acabado','color','pintura exterior','pintura interior'],
    cat:'Pintura', title:'Servicio de pintura', desc:'Pintura de interiores o exteriores.' },
  { keys:['limpiez','limpiar','aseo','orden','basura','polvo','desinfect','higiene','lavado','alfombra','ventana sucia','oficina limpia'],
    cat:'Limpieza', title:'Servicio de limpieza', desc:'Limpieza profesional del espacio.' },
  { keys:['jardin','poda','césped','pasto','plantas','árboles','cortar','siembra','landscap','jardiner','fumigación','plaga'],
    cat:'Jardinería', title:'Servicio de jardinería', desc:'Mantenimiento de jardín y áreas verdes.' },
  { keys:['cerrajer','cerradura','llave','chapa','candado','puerta trabada','no abre','asegurar','cambiar chapa','duplicado de llave'],
    cat:'Cerrajería', title:'Servicio de cerrajería', desc:'Servicio de cerrajero profesional.' },
  { keys:['mudanza','mudarse','traslado','carga','mover','camión','llevar muebles','empacar','cajas','transporte de muebles'],
    cat:'Mudanzas', title:'Servicio de mudanza', desc:'Traslado y transporte de pertenencias.' },
  { keys:['reparación','arreglar','componer','fix','roto','dañado','no funciona','descompuesto','mantenimiento general'],
    cat:'Reparaciones', title:'Reparación general', desc:'Reparación y mantenimiento del hogar.' },
  { keys:['niñera','cuido','cuidado de niños','babysitter','canguro','guardería','cuidado adulto mayor','enfermera','salud en casa','cuidador'],
    cat:'Salud y Cuidados', title:'Servicio de cuidado personal', desc:'Servicio de cuidado y acompañamiento.' },
  { keys:['mecánic','carro','auto','vehículo','motor','frenos','aceite','llanta','batería','carburador','transmisión','arranque'],
    cat:'Mecánica', title:'Servicio mecánico', desc:'Revisión y reparación de vehículo.' },
];

function aiMatchService(text, categories) {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  let best = null, bestScore = 0;
  for (const rule of AI_RULES) {
    const score = rule.keys.filter(k => t.includes(k.normalize('NFD').replace(/[\u0300-\u036f]/g,''))).length;
    if (score > bestScore) { bestScore = score; best = rule; }
  }
  if (!best || bestScore === 0) return null;
  const cat = categories.find(c => c.name === best.cat);
  return cat ? { cat, title: best.title, desc: best.desc } : null;
}

function NewOrderPage({ setTab, openChat }) {
  const toast = useToast();
  const [categories, setCategories]     = useState([]);
  const [query, setQuery]               = useState('');
  const [aiLoading, setAiLoading]       = useState(false);
  const [aiMatch, setAiMatch]           = useState(null);
  const [techs, setTechs]               = useState([]);
  const [techsLoading, setTechsLoading] = useState(false);
  const [allTechs, setAllTechs]         = useState([]);
  const [selTech, setSelTech]           = useState(null);
  const [address, setAddress]           = useState('');
  const [city, setCity]                 = useState('San Salvador');
  const [submitting, setSubmitting]     = useState(false);
  const [done, setDone]                 = useState(false);

  useEffect(() => {
    apiFetch('/catalog/categories').then(d => setCategories(d.data || [])).catch(() => {});
    // Load all top available techs immediately on mount
    setTechsLoading(true);
    apiFetch('/catalog/technicians')
      .then(d => { setAllTechs(d.data || []); setTechs(d.data || []); })
      .catch(() => {})
      .finally(() => setTechsLoading(false));
  }, []);

  const runSearch = async (q) => {
    if (!q.trim()) {
      setAiMatch(null);
      setTechs(allTechs);
      return;
    }
    setAiLoading(true);
    const match = aiMatchService(q, categories);
    if (!match) {
      apiFetch('/search/missed', { method: 'POST', body: { query: q } }).catch(() => {});
      toast.info('¡Estamos trabajando para tener ese servicio pronto! 🛠️ Mientras tanto, prueba: "plomero", "electricista", "limpieza"...');
      setAiLoading(false);
      return;
    }
    setAiMatch(match);
    setTechsLoading(true);
    setAiLoading(false);
    try {
      const d = await apiFetch(`/catalog/technicians?category_id=${match.cat.id}`);
      setTechs(d.data || []);
    } catch { toast.error('Error cargando técnicos'); }
    finally { setTechsLoading(false); }
  };

  const submit = async () => {
    if (!aiMatch) return toast.error('Primero describe qué necesitas');
    if (!address.trim()) return toast.error('Ingresa tu dirección');
    setSubmitting(true);
    try {
      const svcs = await apiFetch(`/catalog/services?category_id=${aiMatch.cat.id}`);
      const svc = (svcs.data || [])[0];
      await apiFetch('/client/orders', { method:'POST', body: {
        category_id: aiMatch.cat.id,
        service_id: svc?.id || null,
        title: aiMatch.title,
        description: query,
        address, city,
        priority: 'medium',
      }});
      setDone(true);
      toast.success('¡Orden publicada! Los técnicos te enviarán propuestas.');
    } catch(err) {
      toast.error(friendlyError(err));
    } finally { setSubmitting(false); }
  };

  if (done) return (
    <div style={{maxWidth:480,margin:'60px auto',textAlign:'center'}}>
      <div style={{width:80,height:80,borderRadius:'50%',background:'linear-gradient(135deg,#10B981,#059669)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 20px',boxShadow:'0 8px 24px rgba(16,185,129,.3)'}}>
        <span className="mi" style={{fontSize:38,color:'#fff'}}>check_circle</span>
      </div>
      <div style={{fontSize:'1.4rem',fontWeight:800,color:'#1e293b',marginBottom:8}}>¡Orden publicada!</div>
      <div style={{color:'#6B7280',marginBottom:28,lineHeight:1.7}}>Los técnicos de <strong>{aiMatch?.cat?.name}</strong> recibirán tu solicitud y te enviarán propuestas pronto.</div>
      <div style={{display:'flex',gap:12,justifyContent:'center'}}>
        <button onClick={() => setTab('my-orders')} style={{background:'#6366F1',color:'#fff',border:'none',borderRadius:12,padding:'12px 24px',fontWeight:700,cursor:'pointer',display:'flex',alignItems:'center',gap:6}}>
          <span className="mi">list_alt</span>Ver mis órdenes
        </button>
        <button onClick={() => { setDone(false); setQuery(''); setAiMatch(null); setTechs([]); setSelTech(null); setAddress(''); }}
          style={{background:'#F1F5F9',color:'#374151',border:'none',borderRadius:12,padding:'12px 24px',fontWeight:700,cursor:'pointer'}}>
          Nueva búsqueda
        </button>
      </div>
    </div>
  );

  const HINTS = ['Plomero urgente','Electricista','Pintar mi sala','Limpieza','Niñera','Mecánico','Jardinero','Cerrajero'];

  return (
    <div style={{maxWidth:820,margin:'0 auto'}}>

      {/* ── Hero AI Search ────────────────────────────────────────────────── */}
      <div className="ai-hero-box" style={{background:'linear-gradient(135deg,#4F46E5,#7C3AED)',borderRadius:20,padding:'28px 24px',marginBottom:24,position:'relative',overflow:'hidden'}}>
        <div style={{position:'absolute',top:-50,right:-50,width:180,height:180,background:'rgba(255,255,255,.07)',borderRadius:'50%'}} />
        <div style={{position:'relative'}}>
          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:6}}>
            <span className="mi" style={{color:'#FCD34D',fontSize:20}}>auto_awesome</span>
            <span style={{color:'rgba(255,255,255,.8)',fontSize:'.8rem',fontWeight:700,letterSpacing:1}}>ASISTENTE IA</span>
            {aiMatch && (
              <span style={{marginLeft:'auto',background:'rgba(255,255,255,.2)',borderRadius:20,padding:'3px 12px',fontSize:'.78rem',fontWeight:700,color:'#fff',display:'flex',alignItems:'center',gap:5}}>
                <span className="mi" style={{fontSize:13}}>check_circle</span>{aiMatch.cat.name} detectado
              </span>
            )}
          </div>
          <h2 style={{color:'#fff',margin:'0 0 16px',fontSize:'1.3rem',fontWeight:800}}>¿Qué servicio necesitas?</h2>
          <div className="ai-search-row" style={{display:'flex',gap:10,marginBottom:12}}>
            <input value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => e.key==='Enter' && runSearch(query)}
              placeholder='Ej: "Fuga en mi baño", "Quiero pintar mi sala", "Electricista urgente"...'
              style={{flex:1,border:'none',borderRadius:12,padding:'13px 16px',fontSize:'.92rem',outline:'none',boxShadow:'0 2px 8px rgba(0,0,0,.15)',color:'#1e293b'}}
            />
            <button onClick={() => runSearch(query)} disabled={aiLoading || !query.trim()}
              style={{background:'#FCD34D',color:'#1e293b',border:'none',borderRadius:12,padding:'13px 20px',fontWeight:800,fontSize:'.9rem',cursor:'pointer',flexShrink:0,display:'flex',alignItems:'center',gap:6,opacity:(!query.trim()||aiLoading)?0.7:1}}>
              {aiLoading
                ? <span className="mi" style={{animation:'spin 1s linear infinite',fontSize:18}}>refresh</span>
                : <span className="mi" style={{fontSize:18}}>search</span>}
              {aiLoading ? '...' : 'Buscar'}
            </button>
          </div>
          <div className="ai-hints-row" style={{display:'flex',flexWrap:'wrap',gap:7}}>
            {HINTS.map(h => (
              <button key={h} onClick={() => { setQuery(h); runSearch(h); }}
                style={{background:'rgba(255,255,255,.15)',border:'1px solid rgba(255,255,255,.3)',borderRadius:20,padding:'5px 12px',fontSize:'.78rem',color:'#fff',cursor:'pointer',fontWeight:500}}>
                {h}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Technician suggestions ──────────────────────────────────────── */}
      <div style={{marginBottom:24}}>
        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:14}}>
          <span className="mi" style={{color:'#6366F1',fontSize:20}}>group</span>
          <span style={{fontWeight:700,color:'#1e293b'}}>
            {techsLoading
              ? 'Cargando técnicos...'
              : aiMatch
                ? `${techs.length} técnico${techs.length!==1?'s':''} en ${aiMatch.cat.name}`
                : `${techs.length} técnico${techs.length!==1?'s':''} disponibles`}
          </span>
          {selTech && (
            <span style={{marginLeft:'auto',background:'#DCFCE7',color:'#166534',borderRadius:20,padding:'3px 10px',fontSize:'.78rem',fontWeight:700,display:'flex',alignItems:'center',gap:4}}>
              <span className="mi" style={{fontSize:13}}>check</span>{selTech.full_name?.split(' ')[0]} seleccionado
            </span>
          )}
        </div>
        {techsLoading
          ? <div style={{display:'flex',justifyContent:'center',padding:32}}><Spinner /></div>
          : techs.length === 0
            ? <div style={{textAlign:'center',color:'var(--gray)',padding:24,background:'var(--light)',borderRadius:12}}>
                No hay técnicos disponibles en esta categoría por el momento.
              </div>
            : (
              <div className="tech-cards-sm-row" style={{display:'flex',gap:14,overflowX:'auto',paddingBottom:8}}>
                {techs.map(t => {
                  const stars = Math.round(t.average_rating || 0);
                  const sel = selTech?.id === t.id;
                  return (
                    <div key={t.id} onClick={() => setSelTech(sel ? null : t)}
                      style={{minWidth:180,maxWidth:180,background:'#fff',border:`2px solid ${sel?'#6366F1':'#E2E8F0'}`,borderRadius:16,overflow:'hidden',cursor:'pointer',transition:'all .15s',flexShrink:0,boxShadow:sel?'0 0 0 4px rgba(99,102,241,.15)':'none'}}>
                      <div style={{background:sel?'linear-gradient(135deg,#4F46E5,#7C3AED)':'linear-gradient(135deg,#94A3B8,#CBD5E1)',height:48,position:'relative'}}>
                        <div style={{position:'absolute',bottom:-20,left:'50%',transform:'translateX(-50%)',width:42,height:42,borderRadius:'50%',background:'#fff',border:`3px solid ${sel?'#6366F1':'#E2E8F0'}`,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:800,fontSize:'1rem',color:sel?'#6366F1':'#64748b'}}>
                          {(t.full_name||'T')[0]}
                        </div>
                        {sel && <div style={{position:'absolute',top:6,right:6,background:'#10B981',borderRadius:'50%',width:18,height:18,display:'flex',alignItems:'center',justifyContent:'center'}}><span className="mi" style={{fontSize:12,color:'#fff'}}>check</span></div>}
                      </div>
                      <div style={{padding:'26px 12px 14px',textAlign:'center'}}>
                        <div style={{fontWeight:700,fontSize:'.84rem',color:'#1e293b',marginBottom:2,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{t.full_name}</div>
                        <div style={{display:'flex',justifyContent:'center',gap:1,marginBottom:4}}>
                          {[1,2,3,4,5].map(i=><span key={i} className="mi" style={{fontSize:11,color:i<=stars?'#F59E0B':'#D1D5DB'}}>star</span>)}
                          <span style={{fontSize:'.72rem',color:'#374151',marginLeft:2,fontWeight:600}}>{Number(t.average_rating||0).toFixed(1)}</span>
                        </div>
                        <div style={{fontSize:'.72rem',color:'#6B7280',marginBottom:6}}>{t.city} · {t.completed_orders||0} trabajos</div>
                        {t.availability_status==='disponible'
                          ? <span style={{background:'#DCFCE7',color:'#166534',borderRadius:20,padding:'2px 8px',fontSize:'.68rem',fontWeight:700}}>Disponible</span>
                          : <span style={{background:'#FEF3C7',color:'#92400E',borderRadius:20,padding:'2px 8px',fontSize:'.68rem',fontWeight:700}}>Ocupado</span>}
                        {openChat && t.user_id && (
                          <button onClick={e=>{e.stopPropagation();openChat(t);}} style={{marginTop:6,display:'flex',alignItems:'center',justifyContent:'center',gap:4,background:'#10B981',border:'none',borderRadius:8,padding:'4px 10px',color:'#fff',fontSize:'.7rem',fontWeight:700,cursor:'pointer',width:'100%'}}>
                            <span className="mi" style={{fontSize:13}}>chat</span>Chat
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
      </div>

      {/* ── Quick form (only shows after AI match) ──────────────────────── */}
      {aiMatch && (
        <div style={{background:'#fff',border:'1.5px solid #E2E8F0',borderRadius:16,padding:'22px 20px'}}>
          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:16}}>
            <div style={{background:'#EEF2FF',borderRadius:8,padding:6}}>
              <span className="mi" style={{color:'#6366F1',fontSize:18}}>edit_note</span>
            </div>
            <div>
              <div style={{fontWeight:700,color:'#1e293b',fontSize:'.95rem'}}>Solo falta tu dirección</div>
              <div style={{fontSize:'.78rem',color:'#6B7280'}}>Los técnicos disponibles recibirán tu solicitud</div>
            </div>
          </div>

          <div style={{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}}>
            <span style={{background:'#EEF2FF',borderRadius:8,padding:'5px 10px',fontSize:'.8rem',fontWeight:600,color:'#4338CA',display:'flex',alignItems:'center',gap:5}}>
              <span className="mi" style={{fontSize:13}}>{CAT_ICONS[aiMatch.cat.name]||'build'}</span>{aiMatch.cat.name}
            </span>
            {selTech && (
              <span style={{background:'#EDE9FE',borderRadius:8,padding:'5px 10px',fontSize:'.8rem',fontWeight:600,color:'#5B21B6',display:'flex',alignItems:'center',gap:5}}>
                <span className="mi" style={{fontSize:13}}>person</span>Preferencia: {selTech.full_name}
              </span>
            )}
          </div>

          <div style={{display:'grid',gridTemplateColumns:'2fr 1fr',gap:12,marginBottom:16}}>
            <div>
              <label style={{fontSize:'.8rem',fontWeight:600,color:'#374151',display:'block',marginBottom:5}}>Dirección *</label>
              <input value={address} onChange={e => setAddress(e.target.value)}
                placeholder="Colonia, calle, número"
                style={{width:'100%',border:'1.5px solid #D1D5DB',borderRadius:10,padding:'11px 12px',fontSize:'.9rem',outline:'none',boxSizing:'border-box'}} />
            </div>
            <div>
              <label style={{fontSize:'.8rem',fontWeight:600,color:'#374151',display:'block',marginBottom:5}}>Ciudad</label>
              <input value={city} onChange={e => setCity(e.target.value)}
                style={{width:'100%',border:'1.5px solid #D1D5DB',borderRadius:10,padding:'11px 12px',fontSize:'.9rem',outline:'none',boxSizing:'border-box'}} />
            </div>
          </div>

          <button onClick={submit} disabled={submitting || !address.trim()}
            style={{width:'100%',background:submitting||!address.trim()?'#94A3B8':'linear-gradient(135deg,#4F46E5,#7C3AED)',color:'#fff',border:'none',borderRadius:12,padding:'14px',fontWeight:800,fontSize:'1rem',cursor:submitting||!address.trim()?'not-allowed':'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:8,transition:'all .2s'}}>
            {submitting
              ? <><span className="mi" style={{animation:'spin 1s linear infinite',fontSize:20}}>refresh</span>Publicando...</>
              : <><span className="mi" style={{fontSize:20}}>send</span>Publicar solicitud{selTech?` · Para: ${selTech.full_name.split(' ')[0]}`:''}</>}
          </button>
          <div style={{textAlign:'center',marginTop:10,fontSize:'.78rem',color:'#9CA3AF'}}>
            Los técnicos disponibles verán tu solicitud y enviarán propuestas con sus precios
          </div>
        </div>
      )}

      {/* ── Empty state ──────────────────────────────────────────────────── */}
      {!aiMatch && !aiLoading && (
        <div style={{textAlign:'center',padding:'40px 20px',color:'#6B7280'}}>
          <span className="mi" style={{fontSize:52,color:'#C7D2FE',display:'block',marginBottom:12}}>search</span>
          <div style={{fontWeight:600,fontSize:'1rem',color:'#374151',marginBottom:6}}>Describe qué necesitas arriba</div>
          <div style={{fontSize:'.85rem'}}>La IA detectará el tipo de servicio y te mostrará los técnicos disponibles al instante</div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   CLIENT: MY ORDERS + ORDER DETAIL
   ═══════════════════════════════════════════════════════════ */
function ClientOrders() {
  const [orders, setOrders] = useState([]);
  const [filter, setFilter] = useState('all');
  const [selOrder, setSelOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();

  const load = () => { setLoading(true); apiFetch('/client/orders').then(d => { setOrders(d.data || []); setLoading(false); }).catch(() => setLoading(false)); };
  useEffect(() => { load(); }, []);

  const filtered = filter === 'all' ? orders : orders.filter(o => o.status === filter);

  if (selOrder) return <ClientOrderDetail order={selOrder} onBack={() => { setSelOrder(null); load(); }} />;

  return (
    <div>
      <div className="page-title">Mis órdenes</div>
      <div className="orders-toolbar">
        <div className="filter-tabs">
          {['all','open','assigned','in_progress','completed','cancelled'].map(s => (
            <div key={s} className={`filter-tab ${filter===s?'active':''}`} onClick={() => setFilter(s)}>
              {s === 'all' ? 'Todas' : STATUS_LABELS[s]}
            </div>
          ))}
        </div>
      </div>
      {loading ? <div className="loading-page"><Spinner /></div>
        : filtered.length === 0 ? <EmptyState icon="list_alt" title="Sin órdenes" desc="Aún no tienes órdenes en esta categoría." />
        : filtered.map(o => (
          <div key={o.id} className="order-card" onClick={() => setSelOrder(o)}>
            <div className="order-card-head">
              <div>
                <div className="order-number">Orden #{o.id}</div>
                <div className="order-title">{o.title || o.service_name}</div>
              </div>
              <StatusBadge status={o.status} />
            </div>
            <div className="order-card-meta">
              {o.category_name && <div className="order-meta-item"><span className="mi">category</span>{o.category_name}</div>}
              {o.city && <div className="order-meta-item"><span className="mi">location_on</span>{o.city}</div>}
              <div className="order-meta-item"><span className="mi">schedule</span>{fmtDate(o.created_at)}</div>
              {o.priority && <div className="order-meta-item"><span className="mi">flag</span>{PRIORITY_LABELS[o.priority]}</div>}
            </div>
            <div className="order-card-footer">
              {o.proposal_count > 0 && <span className="proposal-count"><span className="mi">local_offer</span> {o.proposal_count} propuesta{o.proposal_count !== 1 ? 's' : ''}</span>}
              {(o.views_count > 0) && <span style={{fontSize:'.8rem',color:'#8B5CF6',display:'flex',alignItems:'center',gap:3}}><span className="mi" style={{fontSize:16}}>visibility</span>{o.views_count} técnico{o.views_count!==1?'s':''} vieron</span>}
              <span style={{fontSize:'.82rem',color:'var(--gray)'}}>Ver detalles →</span>
            </div>
          </div>
        ))}
    </div>
  );
}

function ClientOrderDetail({ order: initOrder, onBack }) {
  const [order, setOrder] = useState(initOrder);
  const [proposals, setProposals] = useState([]);
  const [showRate, setShowRate] = useState(false);
  const [showDispute, setShowDispute] = useState(false);
  const [rating, setRating] = useState(5);
  const [rComment, setRComment] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const toast = useToast();

  useEffect(() => {
    apiFetch(`/client/orders/${order.id}`).then(d => { if (d.data) { setOrder(d.data); setProposals(d.data.proposals || []); } }).catch(() => {});
  }, []);

  const acceptProposal = async (pid) => {
    try {
      await apiFetch(`/client/orders/${order.id}/accept-proposal/${pid}`, { method:'POST' });
      toast.success('Propuesta aceptada — el técnico fue notificado');
      apiFetch(`/client/orders/${order.id}`).then(d => { if (d.data) { setOrder(d.data); setProposals(d.data.proposals || []); } });
    } catch (err) { toast.error(friendlyError(err)); }
  };

  const submitRate = async () => {
    try {
      await apiFetch(`/client/orders/${order.id}/rate`, { method:'POST', body:{ rating, comment: rComment } });
      toast.success('¡Calificación enviada!');
      setShowRate(false);
      apiFetch(`/client/orders/${order.id}`).then(d => { if (d.data) setOrder(d.data); });
    } catch (err) { toast.error(friendlyError(err)); }
  };

  const submitDispute = async () => {
    try {
      await apiFetch(`/client/orders/${order.id}/dispute`, { method:'POST', body:{ reason: disputeReason } });
      toast.success('Disputa abierta — el equipo revisará el caso');
      setShowDispute(false);
    } catch (err) { toast.error(friendlyError(err)); }
  };

  return (
    <div>
      <button className="btn btn-ghost btn-sm" onClick={onBack} style={{marginBottom:16}}><span className="mi">arrow_back</span>Volver</button>
      <div className="order-detail-header">
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:12}}>
          <div>
            <div style={{fontSize:'.82rem',color:'var(--gray)'}}>Orden #{order.id}</div>
            <div className="order-detail-title">{order.title || order.service_name}</div>
          </div>
          <StatusBadge status={order.status} />
        </div>
        {order.description && <p style={{marginTop:12,lineHeight:1.65,color:'var(--navy-light)'}}>{order.description}</p>}
        <div className="order-info-grid">
          {order.category_name && <div className="order-info-item"><label>Categoría</label><span>{order.category_name}</span></div>}
          {order.service_name && <div className="order-info-item"><label>Servicio</label><span>{order.service_name}</span></div>}
          {order.city && <div className="order-info-item"><label>Ciudad</label><span>{order.city}</span></div>}
          <div className="order-info-item"><label>Prioridad</label><span>{PRIORITY_LABELS[order.priority] || order.priority}</span></div>
          <div className="order-info-item"><label>Creada</label><span>{fmtDate(order.created_at)}</span></div>
          {order.budget_min && <div className="order-info-item"><label>Presupuesto</label><span>{fmtMoney(order.budget_min)}–{fmtMoney(order.budget_max)}</span></div>}
        </div>
        <div style={{marginTop:16,display:'flex',gap:10,flexWrap:'wrap'}}>
          {order.status === 'completed' && !order.my_rating && (
            <button className="btn btn-primary btn-sm" onClick={() => setShowRate(true)}><span className="mi">star</span>Calificar</button>
          )}
          {['assigned','in_progress','completed'].includes(order.status) && !order.disputed && (
            <button className="btn btn-danger btn-sm" onClick={() => setShowDispute(true)}><span className="mi">report</span>Abrir disputa</button>
          )}
        </div>
      </div>

      {/* Proposals */}
      {order.status === 'open' && (
        <div>
          <h3 style={{fontWeight:700,marginBottom:16}}>Propuestas ({proposals.length})</h3>
          {proposals.length === 0
            ? <EmptyState icon="local_offer" title="Sin propuestas aún" desc="Los técnicos enviarán sus cotizaciones pronto." />
            : proposals.map(p => (
              <div key={p.id} className="proposal-card">
                <div className="proposal-head">
                  <div className="avatar">{(p.tech_name||'T').charAt(0)}</div>
                  <div className="proposal-tech-info">
                    <div className="proposal-tech-name">{p.tech_name}</div>
                    <div className="proposal-tech-meta">
                      <Stars value={p.tech_rating || 0} /><span>{Number(p.tech_rating||0).toFixed(1)}</span>
                      <span>{p.tech_completed || 0} trabajos</span>
                    </div>
                  </div>
                  <div style={{textAlign:'right'}}>
                    <div className="proposal-price">{fmtMoney(p.price)}</div>
                    <div className="proposal-price-sub">{p.estimated_hours ? `~${p.estimated_hours}h` : 'Precio fijo'}</div>
                  </div>
                </div>
                {p.comment && <p className="proposal-comment">{p.comment}</p>}
                <div className="proposal-footer">
                  {p.available_date && <span style={{fontSize:'.82rem',color:'var(--gray)'}}><span className="mi">calendar_today</span> {fmtDate(p.available_date)}</span>}
                  <button className="btn btn-primary btn-sm" onClick={() => acceptProposal(p.id)}><span className="mi">check</span>Aceptar propuesta</button>
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Rating modal */}
      <Modal open={showRate} onClose={() => setShowRate(false)} title="Calificar técnico"
        footer={<><button className="btn btn-ghost" onClick={() => setShowRate(false)}>Cancelar</button><button className="btn btn-primary" onClick={submitRate}>Enviar calificación</button></>}>
        <div style={{textAlign:'center',marginBottom:16}}>
          <Stars value={rating} max={5} interactive onChange={setRating} />
          <div style={{fontSize:'.85rem',color:'var(--gray)',marginTop:8}}>{['','Muy malo','Malo','Regular','Bueno','Excelente'][rating]}</div>
        </div>
        <div className="form-group">
          <label className="form-label">Comentario (opcional)</label>
          <textarea className="form-input form-textarea" rows={3} placeholder="¿Cómo fue tu experiencia?"
            value={rComment} onChange={e => setRComment(e.target.value)} />
        </div>
      </Modal>

      {/* Dispute modal */}
      <Modal open={showDispute} onClose={() => setShowDispute(false)} title="Abrir disputa"
        footer={<><button className="btn btn-ghost" onClick={() => setShowDispute(false)}>Cancelar</button><button className="btn btn-danger" onClick={submitDispute}>Abrir disputa</button></>}>
        <div className="form-group">
          <label className="form-label">Motivo de la disputa *</label>
          <textarea className="form-input form-textarea" rows={4} placeholder="Describe el problema con detalle..."
            value={disputeReason} onChange={e => setDisputeReason(e.target.value)} required />
        </div>
      </Modal>
    </div>
  );
}


/* ═══════════════════════════════════════════════════════════
   CLIENT: EXPLORE TECHNICIANS
   ═══════════════════════════════════════════════════════════ */
function ExploreTechs({ openChat }) {
  const [techs, setTechs] = useState([]);
  const [categories, setCategories] = useState([]);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [selTech, setSelTech] = useState(null);
  const [sub, setSub] = useState(null);
  const [showSubModal, setShowSubModal] = useState(false);

  useEffect(() => {
    Promise.all([
      apiFetch('/catalog/technicians').then(d => d.data || []),
      apiFetch('/catalog/categories').then(d => d.data || []),
      apiFetch('/client/subscription').then(d => d.data || { active: false }),
    ]).then(([t, c, s]) => { setTechs(t); setCategories(c); setSub(s); setLoading(false); }).catch(() => setLoading(false));
  }, []);

  const filtered = techs.filter(t => {
    const q = search.toLowerCase();
    const matchSearch = !q || (t.full_name || '').toLowerCase().includes(q) || (t.bio||'').toLowerCase().includes(q) || (t.specialties_names||'').toLowerCase().includes(q);
    const matchCat = !catFilter || (t.specialties_names||'').includes(categories.find(c => c.id==catFilter)?.name || '');
    return matchSearch && matchCat;
  });

  if (selTech) return <TechProfileDetail tech={selTech} onBack={() => setSelTech(null)} onOrder={() => {}} />;

  if (!loading && sub !== null && !sub.active) {
    return (
      <div>
        {showSubModal && <SubscriptionModal onClose={() => setShowSubModal(false)} onSuccess={() => { setSub({ active: true }); setShowSubModal(false); }} />}
        <div className="page-title">Explorar técnicos</div>
        <div style={{maxWidth:460,margin:'40px auto',textAlign:'center'}}>
          <div style={{width:80,height:80,borderRadius:'50%',background:'linear-gradient(135deg,#6366F1,#8B5CF6)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 20px',boxShadow:'0 8px 24px rgba(99,102,241,.3)'}}>
            <span className="mi" style={{fontSize:38,color:'#fff'}}>workspace_premium</span>
          </div>
          <h2 style={{fontWeight:800,color:'#1e293b',marginBottom:12}}>Membresía requerida</h2>
          <p style={{color:'#6B7280',marginBottom:24,lineHeight:1.7}}>Para ver y contactar técnicos verificados necesitas una membresía Premium. Actívala por solo <strong>$6/mes</strong>.</p>
          <button onClick={() => setShowSubModal(true)} style={{background:'linear-gradient(135deg,#6366F1,#8B5CF6)',color:'#fff',border:'none',borderRadius:14,padding:'14px 32px',fontWeight:700,fontSize:'1rem',cursor:'pointer',boxShadow:'0 4px 16px rgba(99,102,241,.35)'}}>
            <span className="mi">workspace_premium</span> Activar Membresía — $6/mes
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-title">Explorar técnicos</div>
      <div className="page-sub">Encuentra al profesional ideal para tu servicio</div>
      <div className="explore-header">
        <div className="search-input-wrap">
          <span className="mi">search</span>
          <input className="form-input search-input" placeholder="Buscar por nombre o especialidad..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="form-input form-select" style={{maxWidth:200}} value={catFilter} onChange={e => setCatFilter(e.target.value)}>
          <option value="">Todas las categorías</option>
          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {loading ? <div className="loading-page"><Spinner /></div>
        : filtered.length === 0 ? <EmptyState icon="search_off" title="Sin resultados" desc="Intenta con otros criterios de búsqueda" />
        : <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(240px,1fr))',gap:16}}>
            {filtered.map(t => <TechSmartCard key={t.id} tech={t} onView={() => setSelTech(t)} onOrder={() => {}} onChat={openChat} />)}
          </div>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   CLIENT: ADDRESSES
   ═══════════════════════════════════════════════════════════ */
function ClientAddresses() {
  const [addresses, setAddresses] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ label:'', address:'', city:'San Salvador', zip:'' });
  const toast = useToast();
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const load = () => apiFetch('/client/addresses').then(d => setAddresses(d.addresses || [])).catch(() => {});
  useEffect(() => { load(); }, []);

  const save = async () => {
    try {
      await apiFetch('/client/addresses', { method:'POST', body: form });
      toast.success('Dirección guardada');
      setShowAdd(false);
      setForm({ label:'', address:'', city:'San Salvador', zip:'' });
      load();
    } catch (err) { toast.error(friendlyError(err)); }
  };
  const del = async (id) => {
    try { await apiFetch(`/client/addresses/${id}`, { method:'DELETE' }); load(); } catch (err) { toast.error(friendlyError(err)); }
  };

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:20}}>
        <div><div className="page-title">Mis direcciones</div><div className="page-sub">Guarda tus direcciones para agilizar las órdenes</div></div>
        <button className="btn btn-primary" onClick={() => setShowAdd(true)}><span className="mi">add</span>Agregar</button>
      </div>
      {addresses.length === 0 ? <EmptyState icon="location_off" title="Sin direcciones" desc="Agrega tu primera dirección" />
        : <div style={{display:'flex',flexDirection:'column',gap:12}}>
            {addresses.map(a => (
              <div key={a.id} className="card card-body" style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <div>
                  <div style={{fontWeight:700}}>{a.label || 'Mi dirección'}</div>
                  <div style={{fontSize:'.88rem',color:'var(--gray)'}}>{a.address}, {a.city}</div>
                </div>
                <button className="btn btn-danger btn-sm" onClick={() => del(a.id)}><span className="mi">delete</span></button>
              </div>
            ))}
          </div>}
      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Nueva dirección"
        footer={<><button className="btn btn-ghost" onClick={() => setShowAdd(false)}>Cancelar</button><button className="btn btn-primary" onClick={save}>Guardar</button></>}>
        <div className="form-group"><label className="form-label">Etiqueta (ej: Casa, Trabajo)</label><input className="form-input" value={form.label} onChange={e => set('label', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Dirección *</label><input className="form-input" required value={form.address} onChange={e => set('address', e.target.value)} /></div>
        <div className="grid-2">
          <div className="form-group"><label className="form-label">Ciudad</label><input className="form-input" value={form.city} onChange={e => set('city', e.target.value)} /></div>
          <div className="form-group"><label className="form-label">Código postal</label><input className="form-input" value={form.zip} onChange={e => set('zip', e.target.value)} /></div>
        </div>
      </Modal>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   SHARED: MEMBERSHIP PAGE (client / tech)
   ═══════════════════════════════════════════════════════════ */
function MembershipPage() {
  const { user } = useAuth();
  const toast = useToast();

  const plans = user?.role === 'client'
    ? [
        { name:'Gratuita', price:0, tag:'', features:['Publica hasta 3 órdenes activas','Recibe propuestas ilimitadas','Calificaciones básicas'] },
        { name:'Premium', price:9.99, tag:'Recomendado', features:['Órdenes activas ilimitadas','Soporte prioritario','Estadísticas avanzadas','Descuentos exclusivos','Técnicos premium primero'], featured:true },
      ]
    : [
        { name:'Bronce', price:0, tag:'', features:['Postular a 3 trabajos/mes','Perfil básico','Acceso a la plataforma'] },
        { name:'Plata', price:14.99, tag:'Popular', features:['Postular a 15 trabajos/mes','Perfil destacado','Acceso a nuevas órdenes antes','Insignia de plata'], featured:false },
        { name:'Oro', price:29.99, tag:'Máximo', features:['Postular ilimitado','Perfil top en búsquedas','Acceso prioritario a órdenes urgentes','Insignia de oro','Dashboard de estadísticas'], featured:true },
      ];

  return (
    <div>
      <div className="page-title">Membresía</div>
      <div className="page-sub">Desbloquea más funciones con un plan premium</div>
      <div style={{display:'flex',gap:20,flexWrap:'wrap',marginTop:8}}>
        {plans.map(p => (
          <div key={p.name} className={`plan-card ${p.featured ? 'featured' : ''}`} style={{minWidth:240,maxWidth:300}}>
            {p.tag && <div className="plan-tag">{p.tag}</div>}
            <div className="plan-name">{p.name}</div>
            <div className="plan-price">{p.price === 0 ? 'Gratis' : `$${p.price}`}</div>
            {p.price > 0 && <div className="plan-price-sub">/mes</div>}
            <div className="plan-features">
              {p.features.map(f => <div key={f} className="plan-feature"><span className="mi">check_circle</span>{f}</div>)}
            </div>
            {p.price > 0
              ? <button className="btn btn-primary" style={{width:'100%'}} onClick={() => toast.info('Pagos integrados próximamente')}><span className="mi">upgrade</span>Activar {p.name}</button>
              : <button className="btn btn-ghost" style={{width:'100%'}} disabled>Plan actual gratuito</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   SHARED: PROFILE PAGE (full, role-aware)
   ═══════════════════════════════════════════════════════════ */
const SPECIALTIES_LIST = ['Plomería','Electricidad','HVAC/Clima','Carpintería','Pintura','Limpieza','Jardinería','Cerrajería','Mecánica','Mudanzas','Albañilería','Refrigeración','Otros'];
const MEDAL_LABELS = { primer_servicio:'Primer Servicio', cinco_servicios:'5 Servicios', diez_servicios:'10 Servicios', veinte_servicios:'20 Servicios', cinco_estrellas:'5 Estrellas ⭐', kyc_verificado:'KYC Verificado' };

function StarDisplay({ value = 0, size = 16 }) {
  const stars = [];
  for (let i = 1; i <= 5; i++) {
    const filled = value >= i ? 'star' : value >= i - 0.5 ? 'star_half' : 'star_border';
    stars.push(<span key={i} className="mi" style={{ fontSize: size, color: '#f59e0b', lineHeight: 1 }}>{filled}</span>);
  }
  return <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>{stars}<span style={{ fontSize: 13, color: '#6b7280', marginLeft: 4 }}>{value > 0 ? Number(value).toFixed(1) : 'Sin calificaciones'}</span></div>;
}

function ProfilePage() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const role = user?.role;

  /* ── common state ── */
  const [profile, setProfile] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [activeTab, setActiveTab] = useState('info');
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const fileInputRef = useRef(null);

  /* ── info form ── */
  const [form, setForm] = useState({ full_name: '', phone: '', whatsapp: '', bio: '', city: '', department: '' });
  const setF = (k, v) => setForm(f => ({ ...f, [k]: v }));

  /* ── password form ── */
  const [pwForm, setPwForm] = useState({ current: '', new_pass: '', confirm: '' });
  const [showPw, setShowPw] = useState({ current: false, new_pass: false, confirm: false });
  const setPw = (k, v) => setPwForm(f => ({ ...f, [k]: v }));

  /* ── client-specific ── */
  const [addresses, setAddresses] = useState([]);
  const [addrForm, setAddrForm] = useState({ alias: '', address: '', city: '', department: '' });
  const [showAddrForm, setShowAddrForm] = useState(false);
  const [addingAddr, setAddingAddr] = useState(false);

  /* ── technician-specific ── */
  const [specialties, setSpecialties] = useState([]);
  const [medals, setMedals] = useState([]);
  const [kycDocs, setKycDocs] = useState([]);
  const [categories, setCategories] = useState([]);

  const loadProfile = async () => {
    try {
      setLoadingProfile(true);
      const d = await apiFetch('/auth/me');
      const p = d.profile || {};
      setProfile(p);
      setForm({
        full_name: p.full_name || d.user?.full_name || '',
        phone: d.user?.phone || '',
        whatsapp: d.user?.whatsapp || '',
        bio: p.bio || d.user?.bio || '',
        city: p.city || '',
        department: p.department || '',
      });
      if (role === 'technician') {
        const sp = p.specialties;
        if (sp) {
          try { setSpecialties(typeof sp === 'string' && sp.startsWith('[') ? JSON.parse(sp) : sp.split(',').map(s => s.trim()).filter(Boolean)); }
          catch { setSpecialties([]); }
        }
      }
    } catch (e) { toast.error('Error cargando perfil'); }
    finally { setLoadingProfile(false); }
  };

  useEffect(() => { loadProfile(); }, []);

  useEffect(() => {
    if (role === 'client') {
      apiFetch('/client/addresses').then(d => setAddresses(d.data || [])).catch(() => {});
    }
    if (role === 'technician') {
      apiFetch('/technician/medals').then(d => setMedals(d.data || [])).catch(() => {});
      apiFetch('/technician/kyc').then(d => setKycDocs(d.documents || [])).catch(() => {});
      apiFetch('/catalog/categories').then(d => setCategories((d.data || []).map(c => c.name))).catch(() => {});
    }
  }, [role]);

  const saveProfile = async () => {
    setSaving(true);
    try {
      const body = { name: form.full_name, phone: form.phone, whatsapp: form.whatsapp, city: form.city, department: form.department };
      if (role === 'technician') { body.bio = form.bio; body.specialties = specialties; }
      await apiFetch('/auth/profile', { method: 'PATCH', body });
      await refreshUser();
      toast.success('Perfil actualizado');
    } catch (err) { toast.error(friendlyError(err)); } finally { setSaving(false); }
  };

  const savePassword = async () => {
    if (pwForm.new_pass !== pwForm.confirm) { toast.error('Las contraseñas no coinciden'); return; }
    if (pwForm.new_pass.length < 8) { toast.error('Mínimo 8 caracteres'); return; }
    try {
      await apiFetch('/auth/password', { method: 'PATCH', body: { currentPassword: pwForm.current, newPassword: pwForm.new_pass } });
      toast.success('Contraseña actualizada');
      setPwForm({ current: '', new_pass: '', confirm: '' });
    } catch (err) { toast.error(friendlyError(err)); }
  };

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)) { toast.error('Solo JPG, PNG o WebP'); return; }
    setUploadingPhoto(true);
    try {
      const fd = new FormData();
      fd.append('photo', file);
      const token = localStorage.getItem('cw_token');
      const res = await fetch('/api/auth/profile-photo', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
      const d = await res.json();
      if (!d.success) throw new Error(d.message);
      setProfile(p => ({ ...p, profile_image_url: d.photoUrl }));
      toast.success('Foto actualizada');
    } catch (err) { toast.error('Error al subir foto'); } finally { setUploadingPhoto(false); }
  };

  const addAddress = async () => {
    if (!addrForm.alias || !addrForm.address) { toast.warn('Alias y dirección requeridos'); return; }
    setAddingAddr(true);
    try {
      await apiFetch('/client/addresses', { method: 'POST', body: addrForm });
      const d = await apiFetch('/client/addresses');
      setAddresses(d.data || []);
      setAddrForm({ alias: '', address: '', city: '', department: '' });
      setShowAddrForm(false);
      toast.success('Dirección agregada');
    } catch (err) { toast.error(friendlyError(err)); } finally { setAddingAddr(false); }
  };

  const deleteAddress = async (id) => {
    if (!window.confirm('¿Eliminar esta dirección?')) return;
    try {
      await apiFetch(`/client/addresses/${id}`, { method: 'DELETE' });
      setAddresses(a => a.filter(x => x.id !== id));
      toast.success('Dirección eliminada');
    } catch { toast.error('Error al eliminar'); }
  };

  const toggleSpecialty = (sp) => {
    setSpecialties(prev => prev.includes(sp) ? prev.filter(s => s !== sp) : prev.length >= 5 ? (toast.warn('Máximo 5 especialidades'), prev) : [...prev, sp]);
  };

  const photoUrl = profile?.profile_image_url ? profile.profile_image_url.startsWith('http') ? profile.profile_image_url : profile.profile_image_url : null;
  const displayName = form.full_name || user?.full_name || user?.email || 'Usuario';

  // KYC seals
  const isVerified = profile?.kyc_status === 'approved';
  const earnedMedals = medals.filter(m => m.is_obtained);

  const TABS = role === 'technician'
    ? [{ id: 'info', label: 'Información', icon: 'person' }, { id: 'specialties', label: 'Especialidades', icon: 'construction' }, { id: 'medals', label: 'Medallas', icon: 'emoji_events' }, { id: 'certs', label: 'Certificaciones', icon: 'verified' }, { id: 'security', label: 'Seguridad', icon: 'lock' }]
    : [{ id: 'info', label: 'Información', icon: 'person' }, { id: 'addresses', label: 'Direcciones', icon: 'location_on' }, { id: 'membership', label: 'Membresía', icon: 'workspace_premium' }, { id: 'security', label: 'Seguridad', icon: 'lock' }];

  if (loadingProfile) return <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><Spinner /></div>;

  return (
    <div style={{ maxWidth: 1000, margin: '0 auto' }}>
      {/* ── Profile Header Card ── */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
            {/* Avatar with upload */}
            <div style={{ position: 'relative', flexShrink: 0 }}>
              <div style={{ width: 100, height: 100, borderRadius: '50%', overflow: 'hidden', background: 'linear-gradient(135deg,#1665c0,#5c6bc0)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 16px rgba(0,0,0,.15)', cursor: 'pointer' }} onClick={() => fileInputRef.current?.click()}>
                {photoUrl
                  ? <img src={photoUrl} alt="Avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <span style={{ fontSize: 38, fontWeight: 800, color: '#fff' }}>{displayName.charAt(0).toUpperCase()}</span>}
              </div>
              <button onClick={() => fileInputRef.current?.click()} disabled={uploadingPhoto} style={{ position: 'absolute', bottom: 0, right: 0, width: 30, height: 30, borderRadius: '50%', background: '#1665c0', border: '2px solid #fff', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                {uploadingPhoto ? <Spinner /> : <span className="mi" style={{ fontSize: 16 }}>camera_alt</span>}
              </button>
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={handlePhotoChange} />
            </div>
            {/* Name / email / meta */}
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#1a1d3d', marginBottom: 4 }}>{displayName}</div>
              <div style={{ color: '#6b7280', marginBottom: 8 }}>{user?.email}</div>
              <StarDisplay value={parseFloat(profile?.average_rating || 0)} />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                <span style={{ background: '#eff6ff', color: '#1665c0', border: '1px solid #bfdbfe', borderRadius: 20, padding: '3px 12px', fontSize: 13, fontWeight: 600 }}>
                  {role === 'admin' ? '👑 Administrador' : role === 'technician' ? '🔧 Técnico' : '👤 Cliente'}
                </span>
                <span style={{ background: '#f3f4f6', color: '#6b7280', borderRadius: 20, padding: '3px 12px', fontSize: 13 }}>
                  Miembro desde {fmtDate(user?.created_at)}
                </span>
                {role === 'technician' && (
                  <span style={{ background: isVerified ? '#f0fdf4' : '#fff7ed', color: isVerified ? '#16a34a' : '#c2530f', border: `1px solid ${isVerified ? '#bbf7d0' : '#fcd34d'}`, borderRadius: 20, padding: '3px 12px', fontSize: 13, fontWeight: 600 }}>
                    <span className="mi" style={{ fontSize: 14, verticalAlign: 'middle' }}>{isVerified ? 'verified_user' : 'pending'}</span> {isVerified ? 'Verificado' : profile?.kyc_status === 'pending' ? 'Verificación pendiente' : profile?.kyc_status === 'rejected' ? 'Verificación rechazada' : 'Sin verificar'}
                  </span>
                )}
                {role === 'technician' && profile?.average_rating > 0 && (
                  <span style={{ background: '#fefce8', color: '#854d0e', border: '1px solid #fde68a', borderRadius: 20, padding: '3px 12px', fontSize: 13, fontWeight: 600 }}>
                    {profile.completed_orders || 0} servicios completados
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Tabs ── */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 20, background: '#f1f5f9', borderRadius: 12, padding: 4, flexWrap: 'wrap' }}>
        {TABS.map(t => (
          <button key={t.id} onClick={() => setActiveTab(t.id)} style={{ flex: 1, minWidth: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 16px', borderRadius: 8, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 14, background: activeTab === t.id ? '#fff' : 'transparent', color: activeTab === t.id ? '#1665c0' : '#64748b', boxShadow: activeTab === t.id ? '0 1px 6px rgba(0,0,0,.1)' : 'none', transition: 'all .2s' }}>
            <span className="mi" style={{ fontSize: 18 }}>{t.icon}</span>{t.label}
          </button>
        ))}
      </div>

      {/* ── TAB: Info ── */}
      {activeTab === 'info' && (
        <div className="card">
          <div className="card-header"><span className="fw-600">Información personal</span></div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div className="form-group"><label className="form-label">Nombre completo</label><input className="form-input" value={form.full_name} onChange={e => setF('full_name', e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Correo electrónico</label><input className="form-input" value={user?.email} disabled style={{ opacity: .6 }} /></div>
              <div className="form-group"><label className="form-label">Teléfono</label><input className="form-input" value={form.phone} onChange={e => setF('phone', e.target.value)} placeholder="+503 7000-0000" /></div>
              <div className="form-group"><label className="form-label">WhatsApp</label><input className="form-input" value={form.whatsapp} onChange={e => setF('whatsapp', e.target.value)} placeholder="+503 7000-0000" /></div>
              <div className="form-group"><label className="form-label">Ciudad</label><input className="form-input" value={form.city} onChange={e => setF('city', e.target.value)} placeholder="Ej: San Salvador" /></div>
              <div className="form-group"><label className="form-label">Departamento</label><input className="form-input" value={form.department} onChange={e => setF('department', e.target.value)} placeholder="Ej: San Salvador" /></div>
            </div>
            {role === 'technician' && (
              <div className="form-group"><label className="form-label">Biografía / Sobre mí</label><textarea className="form-input form-textarea" rows={4} value={form.bio} onChange={e => setF('bio', e.target.value)} placeholder="Describa su experiencia y por qué los clientes deberían contratarlo..." maxLength={500} /><span style={{ fontSize: 12, color: '#9ca3af' }}>{form.bio.length}/500</span></div>
            )}
            <button className="btn btn-primary" disabled={saving} onClick={saveProfile} style={{ alignSelf: 'flex-start' }}>{saving ? <Spinner /> : 'Guardar cambios'}</button>
          </div>
        </div>
      )}

      {/* ── TAB: Addresses (client) ── */}
      {activeTab === 'addresses' && role === 'client' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 700, fontSize: '1rem', color: '#1a1d3d' }}>Mis direcciones ({addresses.length}/2)</span>
            {addresses.length < 2 && (
              <button className="btn btn-primary" onClick={() => setShowAddrForm(v => !v)} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="mi" style={{ fontSize: 18 }}>add_location</span> Agregar dirección
              </button>
            )}
          </div>

          {showAddrForm && (
            <div className="card">
              <div className="card-header"><span className="fw-600">Nueva dirección</span></div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                  <div className="form-group"><label className="form-label">Alias</label><input className="form-input" placeholder="Ej: Casa, Oficina" value={addrForm.alias} onChange={e => setAddrForm(a => ({ ...a, alias: e.target.value }))} /></div>
                  <div className="form-group"><label className="form-label">Ciudad</label><input className="form-input" placeholder="Ej: San Salvador" value={addrForm.city} onChange={e => setAddrForm(a => ({ ...a, city: e.target.value }))} /></div>
                </div>
                <div className="form-group"><label className="form-label">Dirección completa</label><input className="form-input" placeholder="Ej: Col. San Benito, Calle La Reforma #123" value={addrForm.address} onChange={e => setAddrForm(a => ({ ...a, address: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Departamento</label><input className="form-input" placeholder="Ej: San Salvador" value={addrForm.department} onChange={e => setAddrForm(a => ({ ...a, department: e.target.value }))} /></div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button className="btn btn-primary" disabled={addingAddr} onClick={addAddress}>{addingAddr ? <Spinner /> : 'Guardar dirección'}</button>
                  <button className="btn btn-outline" onClick={() => setShowAddrForm(false)}>Cancelar</button>
                </div>
              </div>
            </div>
          )}

          {addresses.length === 0 ? (
            <div className="card"><div className="card-body" style={{ textAlign: 'center', padding: '40px 24px', color: '#888' }}>
              <span className="mi" style={{ fontSize: 48, color: '#d1d5db' }}>location_off</span>
              <p style={{ marginTop: 12 }}>No tienes direcciones guardadas.<br /><small>Agrega al menos una para poder solicitar servicios.</small></p>
            </div></div>
          ) : addresses.map(addr => (
            <div key={addr.id} className="card">
              <div className="card-body" style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                <div style={{ width: 44, height: 44, borderRadius: 12, background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <span className="mi" style={{ fontSize: 24, color: '#1665c0' }}>location_on</span>
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, color: '#1a1d3d', marginBottom: 4 }}>{addr.alias}</div>
                  <div style={{ color: '#6b7280', fontSize: 14 }}>{addr.address}</div>
                  {(addr.city || addr.department) && <div style={{ color: '#9ca3af', fontSize: 12, marginTop: 2 }}>{[addr.city, addr.department].filter(Boolean).join(', ')}</div>}
                </div>
                <button onClick={() => deleteAddress(addr.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: 6, borderRadius: 8 }}>
                  <span className="mi">delete</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── TAB: Membership (client) ── */}
      {activeTab === 'membership' && role === 'client' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="card-header"><span className="fw-600">🏅 Plan actual</span></div>
            <div className="card-body">
              {(() => {
                const planType = profile?.membership_type || 'gratuita';
                const isPremium = planType === 'premium';
                const ordersUsed = profile?.orders_this_month || 0;
                const ordersLimit = isPremium ? null : 5;
                const pct = ordersLimit ? Math.min(100, (ordersUsed / ordersLimit) * 100) : 0;
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                      <div style={{ width: 64, height: 64, borderRadius: 16, background: isPremium ? 'linear-gradient(135deg,#f59e0b,#d97706)' : 'linear-gradient(135deg,#6b7280,#9ca3af)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span className="mi" style={{ fontSize: 32, color: '#fff' }}>{isPremium ? 'workspace_premium' : 'card_membership'}</span>
                      </div>
                      <div>
                        <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1a1d3d', textTransform: 'capitalize' }}>{planType === 'gratuita' ? 'Plan Gratuito' : 'Plan Premium'}</div>
                        <div style={{ color: '#6b7280', fontSize: 14 }}>{isPremium ? 'Acceso ilimitado a solicitudes de servicio' : 'Hasta 5 solicitudes por mes'}</div>
                      </div>
                    </div>
                    {!isPremium && (
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                          <span style={{ fontSize: 14, color: '#374151', fontWeight: 600 }}>Órdenes este mes</span>
                          <span style={{ fontSize: 14, color: ordersUsed >= ordersLimit ? '#ef4444' : '#1665c0', fontWeight: 700 }}>{ordersUsed} / {ordersLimit}</span>
                        </div>
                        <div style={{ background: '#e5e7eb', borderRadius: 99, height: 8, overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: pct >= 100 ? '#ef4444' : '#1665c0', borderRadius: 99, transition: 'width .5s' }} />
                        </div>
                      </div>
                    )}
                    {isPremium && (
                      <div style={{ background: '#f0fdf4', borderRadius: 12, padding: '14px 20px', display: 'flex', alignItems: 'center', gap: 12, border: '1px solid #bbf7d0' }}>
                        <span className="mi" style={{ fontSize: 28, color: '#16a34a' }}>check_circle</span>
                        <span style={{ color: '#15803d', fontWeight: 600 }}>Solicitudes ilimitadas activas ✓</span>
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      {[{ id: 'gratuita', name: 'Gratuito', price: '$0/mes', desc: '5 solicitudes/mes', icon: 'card_membership', color: '#6b7280', active: !isPremium },
                        { id: 'premium', name: 'Premium', price: '$5/mes', desc: 'Ilimitado', icon: 'workspace_premium', color: '#d97706', active: isPremium }].map(p => (
                        <div key={p.id} style={{ border: `2px solid ${p.active ? '#1665c0' : '#e5e7eb'}`, borderRadius: 14, padding: '16px 20px', background: p.active ? '#eff6ff' : '#fff' }}>
                          <span className="mi" style={{ fontSize: 24, color: p.color }}>{p.icon}</span>
                          <div style={{ fontWeight: 700, color: '#1a1d3d', marginTop: 8 }}>{p.name}</div>
                          <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#1665c0' }}>{p.price}</div>
                          <div style={{ fontSize: 13, color: '#6b7280' }}>{p.desc}</div>
                          {p.active && <div style={{ marginTop: 8, fontSize: 12, color: '#1665c0', fontWeight: 700 }}>✓ Plan actual</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ── TAB: Specialties (technician) ── */}
      {activeTab === 'specialties' && role === 'technician' && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <span className="fw-600">Especialidades ({specialties.length}/5)</span>
              <button className="btn btn-primary" disabled={saving} onClick={saveProfile}>{saving ? <Spinner /> : 'Guardar'}</button>
            </div>
          </div>
          <div className="card-body">
            <p style={{ color: '#6b7280', marginBottom: 20, fontSize: 14 }}>Selecciona hasta 5 especialidades. Estas ayudan a los clientes a encontrarte.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {(categories.length ? categories : SPECIALTIES_LIST).map(sp => {
                const selected = specialties.includes(sp);
                return (
                  <button key={sp} onClick={() => toggleSpecialty(sp)} style={{ padding: '8px 18px', borderRadius: 50, border: `2px solid ${selected ? '#1665c0' : '#e5e7eb'}`, background: selected ? '#eff6ff' : '#fff', color: selected ? '#1665c0' : '#374151', fontWeight: selected ? 700 : 500, cursor: 'pointer', fontSize: 14, transition: 'all .15s' }}>
                    {selected && <span className="mi" style={{ fontSize: 14, verticalAlign: 'middle', marginRight: 4 }}>check</span>}{sp}
                  </button>
                );
              })}
            </div>
            {specialties.length > 0 && (
              <div style={{ marginTop: 20, padding: '14px 18px', background: '#f0f9ff', borderRadius: 10, border: '1px solid #bae6fd' }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#0369a1', marginBottom: 8 }}>Seleccionadas:</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {specialties.map(s => <span key={s} style={{ background: '#1665c0', color: '#fff', borderRadius: 20, padding: '3px 12px', fontSize: 13, fontWeight: 600 }}>{s}</span>)}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB: Medals (technician) ── */}
      {activeTab === 'medals' && role === 'technician' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="card-header"><span className="fw-600">🏆 Mis Medallas</span></div>
            <div className="card-body">
              {medals.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px 0', color: '#9ca3af' }}><span className="mi" style={{ fontSize: 48 }}>emoji_events</span><p style={{ marginTop: 10 }}>Aún no tienes medallas.<br /><small>Completa órdenes para desbloquear premios.</small></p></div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: 14 }}>
                  {medals.map(m => (
                    <div key={m.id} style={{ border: `2px solid ${m.is_obtained ? '#f59e0b' : '#e5e7eb'}`, borderRadius: 14, padding: '18px 16px', textAlign: 'center', background: m.is_obtained ? '#fffbeb' : '#f9fafb', opacity: m.is_obtained ? 1 : 0.5 }}>
                      <div style={{ fontSize: 36 }}>{m.is_obtained ? '🏆' : '🔒'}</div>
                      <div style={{ fontWeight: 700, fontSize: 14, color: m.is_obtained ? '#92400e' : '#6b7280', marginTop: 8 }}>{MEDAL_LABELS[m.medal_type] || m.medal_type}</div>
                      {m.is_obtained && m.obtained_at && <div style={{ fontSize: 12, color: '#d97706', marginTop: 4 }}>{fmtDate(m.obtained_at)}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="card">
            <div className="card-header"><span className="fw-600">Estadísticas</span></div>
            <div className="card-body">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 14 }}>
                {[['emoji_events', 'Medallas', earnedMedals.length], ['star', 'Calificación', Number(profile?.average_rating || 0).toFixed(1)], ['check_circle', 'Servicios', profile?.completed_orders || 0]].map(([icon, label, val]) => (
                  <div key={label} style={{ textAlign: 'center', padding: '18px 8px', background: '#f8fafc', borderRadius: 12 }}>
                    <span className="mi" style={{ fontSize: 32, color: '#1665c0' }}>{icon}</span>
                    <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#1a1d3d', marginTop: 6 }}>{val}</div>
                    <div style={{ fontSize: 13, color: '#6b7280' }}>{label}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB: Certifications (KYC docs) ── */}
      {activeTab === 'certs' && role === 'technician' && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <span className="fw-600">Certificaciones y KYC</span>
              <span style={{ fontSize: 13, color: '#6b7280' }}>Estado: <strong style={{ color: isVerified ? '#16a34a' : '#d97706' }}>{isVerified ? 'Verificado ✓' : profile?.kyc_status === 'rejected' ? 'Rechazado ✗' : 'Pendiente de revisión'}</strong></span>
            </div>
          </div>
          <div className="card-body">
            {profile?.kyc_rejection_reason && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '12px 16px', marginBottom: 16, color: '#dc2626', fontSize: 14 }}>
                <strong>Motivo de rechazo:</strong> {profile.kyc_rejection_reason}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {[['dui_front','DUI - Frente','badge'],['dui_back','DUI - Reverso','credit_card'],['selfie','Foto tipo selfie con DUI','photo_camera'],['certificate','Certificación profesional','workspace_premium']].map(([type, label, icon]) => {
                const doc = kycDocs.find(d => d.type === type);
                return (
                  <div key={type} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px', background: '#f9fafb', borderRadius: 12, border: '1px solid #e5e7eb' }}>
                    <span className="mi" style={{ fontSize: 28, color: '#1665c0' }}>{icon}</span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, color: '#1a1d3d', fontSize: 14 }}>{label}</div>
                      {doc ? <div style={{ fontSize: 12, color: doc.status === 'approved' ? '#16a34a' : doc.status === 'rejected' ? '#dc2626' : '#d97706', marginTop: 2, fontWeight: 600 }}>{doc.status === 'approved' ? '✓ Aprobado' : doc.status === 'rejected' ? '✗ Rechazado' : '⏳ En revisión'}</div>
                            : <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 2 }}>No subido aún</div>}
                    </div>
                    <span style={{ background: doc ? (doc.status === 'approved' ? '#dcfce7' : doc.status === 'rejected' ? '#fee2e2' : '#fff7ed') : '#f3f4f6', color: doc ? (doc.status === 'approved' ? '#16a34a' : doc.status === 'rejected' ? '#dc2626' : '#d97706') : '#9ca3af', borderRadius: 20, padding: '3px 12px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>
                      {doc ? (doc.status === 'approved' ? 'Aprobado' : doc.status === 'rejected' ? 'Rechazado' : 'Pendiente') : 'Falta'}
                    </span>
                  </div>
                );
              })}
            </div>
            {!isVerified && (
              <div style={{ marginTop: 20, padding: '14px 18px', background: '#eff6ff', borderRadius: 12, border: '1px solid #bfdbfe', color: '#1d4ed8', fontSize: 14 }}>
                <span className="mi" style={{ fontSize: 18, verticalAlign: 'middle', marginRight: 8 }}>info</span>
                Para subir o actualizar tus documentos KYC, ve a la sección <strong>Verificación KYC</strong> en el menú lateral.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB: Security ── */}
      {activeTab === 'security' && (
        <div className="card">
          <div className="card-header"><span className="fw-600">Cambiar contraseña</span></div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 480 }}>
            {[['current', 'Contraseña actual'], ['new_pass', 'Nueva contraseña'], ['confirm', 'Confirmar nueva contraseña']].map(([k, label]) => (
              <div key={k} className="form-group">
                <label className="form-label">{label}</label>
                <div style={{ position: 'relative' }}>
                  <input className="form-input" type={showPw[k] ? 'text' : 'password'} value={pwForm[k]} onChange={e => setPw(k, e.target.value)} style={{ paddingRight: 40 }} />
                  <button type="button" onClick={() => setShowPw(p => ({ ...p, [k]: !p[k] }))} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af' }}>
                    <span className="mi" style={{ fontSize: 20 }}>{showPw[k] ? 'visibility_off' : 'visibility'}</span>
                  </button>
                </div>
              </div>
            ))}
            <button className="btn btn-outline" onClick={savePassword}>Cambiar contraseña</button>
          </div>
        </div>
      )}
    </div>
  );
}


/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: MESSAGES INBOX
   ═══════════════════════════════════════════════════════════ */
function TechMessages({ openChatWith }) {
  const [convs, setConvs] = useState(null);
  const [activeChatWith, setActiveChatWith] = useState(null);

  const load = () =>
    apiFetch('/chat/conversations')
      .then(d => setConvs(d.data || []))
      .catch(() => setConvs([]));

  useEffect(() => {
    load();
    const iv = setInterval(load, 15000);
    return () => clearInterval(iv);
  }, []);

  const openConv = (conv) => {
    const target = { userId: conv.peer_id, name: conv.client_name || conv.tech_name || `Usuario #${conv.peer_id}`, avatar: null };
    setActiveChatWith(target);
    if (openChatWith) openChatWith(conv);
  };

  const fmtTime = (ts) => {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) return d.toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('es-SV', { day: '2-digit', month: 'short' });
  };

  if (convs === null) return (
    <div style={{ display: 'flex', justifyContent: 'center', padding: '48px' }}>
      <span className="spinner" style={{ width: 32, height: 32, border: '3px solid #e0e0e0', borderTopColor: '#1665c0', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.8s linear infinite' }} />
    </div>
  );

  if (convs.length === 0) return (
    <div style={{ textAlign: 'center', padding: '60px 24px', color: '#888' }}>
      <span className="mi" style={{ fontSize: 56, color: '#ccc', display: 'block', marginBottom: 12 }}>chat_bubble_outline</span>
      <p style={{ fontSize: '1rem', fontWeight: 600, marginBottom: 4 }}>No tienes mensajes aún</p>
      <p style={{ fontSize: '.875rem' }}>Cuando un cliente te escriba, aparecerá aquí.</p>
    </div>
  );

  return (
    <div style={{ maxWidth: 600, margin: '0 auto' }}>
      <h2 style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: 16, color: '#1a237e' }}>Mensajes</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {convs.map(conv => (
          <button
            key={conv.peer_id}
            onClick={() => openConv(conv)}
            style={{
              display: 'flex', alignItems: 'center', gap: 12,
              background: '#fff', border: conv.unread > 0 ? '2px solid #1665c0' : '1.5px solid #e8eaf6',
              borderRadius: 14, padding: '12px 16px', cursor: 'pointer',
              textAlign: 'left', width: '100%', boxShadow: '0 1px 4px rgba(0,0,0,.07)',
              transition: 'box-shadow .15s',
            }}
          >
            {/* Avatar */}
            <div style={{
              width: 46, height: 46, borderRadius: '50%', background: '#1665c0',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#fff', fontWeight: 700, fontSize: '1.1rem', flexShrink: 0, position: 'relative',
            }}>
              {(conv.client_name || conv.tech_name || '?').charAt(0).toUpperCase()}
              {conv.unread > 0 && (
                <span style={{
                  position: 'absolute', top: -2, right: -2,
                  background: '#e53935', color: '#fff', borderRadius: '50%',
                  width: 18, height: 18, fontSize: '.65rem', fontWeight: 700,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  border: '2px solid #fff',
                }}>
                  {conv.unread > 9 ? '9+' : conv.unread}
                </span>
              )}
            </div>
            {/* Text */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                <span style={{ fontWeight: conv.unread > 0 ? 700 : 600, fontSize: '.95rem', color: '#212121' }}>
                  {conv.client_name || conv.tech_name || `Usuario #${conv.peer_id}`}
                </span>
                <span style={{ fontSize: '.72rem', color: '#9e9e9e', flexShrink: 0, marginLeft: 6 }}>
                  {fmtTime(conv.last_ts)}
                </span>
              </div>
              <span style={{
                fontSize: '.82rem', color: conv.unread > 0 ? '#1665c0' : '#757575',
                fontWeight: conv.unread > 0 ? 600 : 400,
                display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {conv.last_msg || 'Sin mensajes'}
              </span>
            </div>
            <span className="mi" style={{ color: '#bdbdbd', flexShrink: 0 }}>chevron_right</span>
          </button>
        ))}
      </div>
    </div>
  );
}


/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: DASHBOARD
   ═══════════════════════════════════════════════════════════ */
function TechDashboard({ setTab }) {
  const { user } = useAuth();
  const [data, setData] = useState(null);

  useEffect(() => {
    apiFetch('/technician/dashboard').then(d => setData(d)).catch(() => {});
  }, []);

  const kpis = data ? [
    { icon:'receipt_long', label:'Total trabajos', value: data.total_orders, cls:'kpi-icon-blue' },
    { icon:'check_circle', label:'Completados', value: data.completed_orders, cls:'kpi-icon-green' },
    { icon:'local_offer', label:'Propuestas activas', value: data.active_proposals, cls:'kpi-icon-orange' },
    { icon:'star', label:'Calificación', value: Number(data.avg_rating||0).toFixed(1)+'★', cls:'kpi-icon-gray' },
  ] : [];

  return (
    <div>
      <div className="page-title">¡Hola, {user?.full_name?.split(' ')[0]}! 👷</div>
      <div className="page-sub">Panel de control del técnico</div>
      {data?.kyc_status !== 'approved' && (
        <div style={{background: data?.kyc_status==='rejected' ? 'var(--red-light,#fff5f5)' : 'var(--yellow-light)',border:`1px solid ${data?.kyc_status==='rejected'?'#fca5a5':'#fcd34d'}`,borderRadius:12,padding:'14px 18px',marginBottom:20,display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
          <span className="mi" style={{color: data?.kyc_status==='rejected' ? 'var(--red)' : 'var(--yellow)',fontSize:24}}>warning</span>
          <div style={{flex:1}}>
            <div style={{fontWeight:700}}>
              {data?.kyc_status==='rejected' ? 'Verificación rechazada' :
               data?.kyc_status==='under_review' ? 'Verificación en revisión' :
               'Verificación KYC pendiente'}
            </div>
            <div style={{fontSize:'.88rem',color:'#92400e'}}>
              {data?.kyc_status==='rejected' ? 'Tu documento fue rechazado. Ve a KYC para subir uno nuevo.' :
               data?.kyc_status==='under_review' ? 'Tu DUI está siendo revisado por nuestro equipo. Te avisaremos pronto.' :
               'Debes completar la verificación para postular a trabajos.'}
            </div>
          </div>
          {data?.kyc_status !== 'under_review' && (
            <button className="btn btn-primary btn-sm" onClick={() => setTab('kyc')}>Verificarme</button>
          )}
        </div>
      )}
      <div className="kpi-grid">
        {kpis.map(k => (
          <div key={k.label} className="kpi-card">
            <div className={`kpi-icon ${k.cls}`}><span className="mi">{k.icon}</span></div>
            <div><div className="kpi-value">{k.value ?? '—'}</div><div className="kpi-label">{k.label}</div></div>
          </div>
        ))}
      </div>
      <div style={{display:'flex',gap:12,marginBottom:24,flexWrap:'wrap'}}>
        <button className="btn btn-primary" onClick={() => setTab('available-orders')}><span className="mi">search</span>Ver trabajos disponibles</button>
        <button className="btn btn-ghost" onClick={() => setTab('my-proposals')}><span className="mi">local_offer</span>Mis propuestas</button>
      </div>
      {data?.medals_count > 0 && (
        <div className="card" style={{marginBottom:20}}>
          <div className="card-header"><span className="fw-600">🏅 Tienes {data.medals_count} medalla{data.medals_count!==1?'s':''}</span></div>
          <div className="card-body"><button className="btn btn-ghost btn-sm" onClick={() => setTab('medals')}>Ver mis medallas →</button></div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: AVAILABLE ORDERS
   ═══════════════════════════════════════════════════════════ */
function AvailableOrders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [proposalModal, setProposalModal] = useState(null);
  const toast = useToast();
  const [pForm, setPForm] = useState({ price:'', comment:'', estimated_hours:'', available_date:'' });
  const setPF = (k, v) => setPForm(f => ({ ...f, [k]: v }));

  useEffect(() => {
    apiFetch('/technician/available-orders').then(d => { setOrders(d.data || []); setLoading(false); }).catch(() => setLoading(false));
  }, []);

  const sendProposal = async () => {
    if (!pForm.price) { toast.error('El precio es obligatorio'); return; }
    try {
      await apiFetch('/technician/proposals', { method:'POST', body: { order_id: proposalModal.id, ...pForm } });
      toast.success('Propuesta enviada');
      setProposalModal(null);
      setPForm({ price:'', comment:'', estimated_hours:'', available_date:'' });
      setOrders(os => os.filter(o => o.id !== proposalModal.id));
    } catch (err) { toast.error(friendlyError(err)); }
  };

  return (
    <div>
      <div className="page-title">Trabajos disponibles</div>
      <div className="page-sub">Órdenes abiertas en las categorías de tus servicios</div>
      {loading ? <div className="loading-page"><Spinner /></div>
        : orders.length === 0 ? <EmptyState icon="work_off" title="Sin órdenes disponibles" desc="No hay órdenes abiertas en este momento. Vuelve más tarde." />
        : orders.map(o => (
          <div key={o.id} className="order-card">
            <div className="order-card-head">
              <div>
                <div className="order-number">Orden #{o.id} · <span className={`badge status-${o.priority}`}>{PRIORITY_LABELS[o.priority]||o.priority}</span></div>
                <div className="order-title">{o.title || o.service_name}</div>
              </div>
              {(o.budget_min || o.budget_max) && <div style={{fontFamily:'Poppins',fontWeight:700,color:'var(--green)',fontSize:'1.1rem'}}>{o.budget_min&&o.budget_max?`$${o.budget_min}–$${o.budget_max}`:`$${o.budget_min||o.budget_max}`}</div>}
            </div>
            {o.description && <p style={{fontSize:'.88rem',color:'var(--navy-light)',marginBottom:12,lineHeight:1.55}}>{o.description.length > 160 ? o.description.slice(0,160)+'...' : o.description}</p>}
            <div className="order-card-meta">
              {o.category_name && <div className="order-meta-item"><span className="mi">category</span>{o.category_name}</div>}
              {o.city && <div className="order-meta-item"><span className="mi">location_on</span>{o.city}</div>}
              <div className="order-meta-item"><span className="mi">schedule</span>{timeAgo(o.created_at)}</div>
              <div className="order-meta-item"><span className="mi">local_offer</span>{o.proposal_count||0} propuesta{(o.proposal_count||0)!==1?'s':''}</div>
              {(o.views_count > 0) && <div className="order-meta-item" title="Técnicos que han visto esta orden"><span className="mi" style={{color:'#8B5CF6'}}>visibility</span>{o.views_count} visto{o.views_count!==1?'s':''}</div>}
            </div>
            <div className="order-card-footer">
              <span></span>
              <button className="btn btn-primary btn-sm" onClick={() => {
                setProposalModal(o);
                apiFetch(`/orders/${o.id}/view`, { method: 'POST' }).catch(() => {});
              }}><span className="mi">send</span>Enviar propuesta</button>
            </div>
          </div>
        ))}

      <Modal open={!!proposalModal} onClose={() => setProposalModal(null)} title="Enviar propuesta"
        footer={<><button className="btn btn-ghost" onClick={() => setProposalModal(null)}>Cancelar</button><button className="btn btn-primary" onClick={sendProposal}><span className="mi">send</span>Enviar</button></>}>
        {proposalModal && <div style={{marginBottom:12,padding:12,background:'var(--light)',borderRadius:8,fontSize:'.88rem'}}><strong>{proposalModal.title||proposalModal.service_name}</strong> · {proposalModal.city}</div>}
        <div className="form-group"><label className="form-label">Precio que cobrarías ($) *</label><input className="form-input" type="number" placeholder="0.00" value={pForm.price} onChange={e => setPF('price', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Horas estimadas</label><input className="form-input" type="number" placeholder="ej: 2" value={pForm.estimated_hours} onChange={e => setPF('estimated_hours', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Disponibilidad</label><input className="form-input" type="datetime-local" value={pForm.available_date} onChange={e => setPF('available_date', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Comentario/presentación</label><textarea className="form-input form-textarea" rows={3} placeholder="Cuéntale al cliente por qué eres la mejor opción..." value={pForm.comment} onChange={e => setPF('comment', e.target.value)} /></div>
      </Modal>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: MY PROPOSALS
   ═══════════════════════════════════════════════════════════ */
function MyProposals() {
  const [proposals, setProposals] = useState([]);
  const [loading, setLoading] = useState(true);
  const toast = useToast();

  useEffect(() => {
    apiFetch('/technician/proposals').then(d => { setProposals(d.proposals || []); setLoading(false); }).catch(() => setLoading(false));
  }, []);

  const withdraw = async (id) => {
    try {
      await apiFetch(`/technician/proposals/${id}`, { method:'DELETE' });
      toast.success('Propuesta retirada');
      setProposals(ps => ps.filter(p => p.id !== id));
    } catch (err) { toast.error(friendlyError(err)); }
  };

  const STATUS_P = { pending:'Pendiente', accepted:'Aceptada', rejected:'Rechazada', withdrawn:'Retirada' };

  return (
    <div>
      <div className="page-title">Mis propuestas</div>
      <div className="page-sub">Seguimiento de las propuestas enviadas</div>
      {loading ? <div className="loading-page"><Spinner /></div>
        : proposals.length === 0 ? <EmptyState icon="local_offer" title="Sin propuestas" desc="Cuando envíes propuestas aparecerán aquí" />
        : <div style={{overflowX:'auto'}}>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead><tr><th>Orden</th><th>Precio</th><th>Estado</th><th>Enviada</th><th></th></tr></thead>
                <tbody>
                  {proposals.map(p => (
                    <tr key={p.id}>
                      <td><div style={{fontWeight:600}}>{p.order_title || `#${p.order_id}`}</div><div style={{fontSize:'.78rem',color:'var(--gray)'}}>{p.city}</div></td>
                      <td style={{fontWeight:700}}>{fmtMoney(p.price)}</td>
                      <td><span className={`badge ${p.status==='accepted'?'badge-green':p.status==='rejected'?'badge-red':'badge-gray'}`}>{STATUS_P[p.status]||p.status}</span></td>
                      <td>{timeAgo(p.created_at)}</td>
                      <td>{p.status === 'pending' && <button className="btn btn-ghost btn-sm" onClick={() => withdraw(p.id)}>Retirar</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: MY ORDERS (JOBS)
   ═══════════════════════════════════════════════════════════ */
function TechOrders() {
  const [orders, setOrders] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const toast = useToast();

  const load = () => { setLoading(true); apiFetch('/technician/orders').then(d => { setOrders(d.orders||[]); setLoading(false); }).catch(()=>setLoading(false)); };
  useEffect(() => { load(); }, []);

  const action = async (id, endpoint) => {
    try { await apiFetch(endpoint, { method:'POST' }); toast.success('Estado actualizado'); load(); } catch (err) { toast.error(friendlyError(err)); }
  };

  const filtered = filter === 'all' ? orders : orders.filter(o => o.status === filter);

  return (
    <div>
      <div className="page-title">Mis trabajos</div>
      <div className="orders-toolbar">
        <div className="filter-tabs">
          {['all','assigned','in_progress','completed'].map(s => (
            <div key={s} className={`filter-tab ${filter===s?'active':''}`} onClick={() => setFilter(s)}>{s==='all'?'Todos':STATUS_LABELS[s]}</div>
          ))}
        </div>
      </div>
      {loading ? <div className="loading-page"><Spinner /></div>
        : filtered.length === 0 ? <EmptyState icon="work" title="Sin trabajos" />
        : filtered.map(o => (
          <div key={o.id} className="order-card">
            <div className="order-card-head">
              <div><div className="order-number">#{o.id}</div><div className="order-title">{o.title||o.service_name}</div></div>
              <StatusBadge status={o.status} />
            </div>
            <div className="order-card-meta">
              {o.city && <div className="order-meta-item"><span className="mi">location_on</span>{o.city}</div>}
              {o.client_name && <div className="order-meta-item"><span className="mi">person</span>{o.client_name}</div>}
              <div className="order-meta-item"><span className="mi">schedule</span>{fmtDate(o.created_at)}</div>
            </div>
            <div className="order-card-footer">
              <span></span>
              <div style={{display:'flex',gap:8}}>
                {o.status==='assigned' && <button className="btn btn-primary btn-sm" onClick={() => action(o.id,`/technician/orders/${o.id}/start`)}><span className="mi">play_arrow</span>Iniciar</button>}
                {o.status==='in_progress' && <button className="btn btn-accent btn-sm" onClick={() => action(o.id,`/technician/orders/${o.id}/complete`)}><span className="mi">check</span>Completar</button>}
              </div>
            </div>
          </div>
        ))}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: MY SERVICES
   ═══════════════════════════════════════════════════════════ */
function MyServices() {
  const [services, setServices] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [selSvc, setSelSvc] = useState('');
  const toast = useToast();

  const load = () => apiFetch('/technician/services').then(d => setServices(d.services||[])).catch(()=>{});
  useEffect(() => {
    load();
    apiFetch('/catalog/services').then(d => setCatalog(d.services||[])).catch(()=>{});
  }, []);

  const add = async () => {
    if (!selSvc) { toast.error('Selecciona un servicio'); return; }
    try { await apiFetch('/technician/services', { method:'POST', body:{ service_id: selSvc } }); toast.success('Servicio agregado'); setShowAdd(false); load(); } catch (err) { toast.error(friendlyError(err)); }
  };
  const del = async (id) => {
    try { await apiFetch(`/technician/services/${id}`, { method:'DELETE' }); load(); } catch (err) { toast.error(friendlyError(err)); }
  };

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:20}}>
        <div><div className="page-title">Mis servicios</div><div className="page-sub">Los servicios que ofreces</div></div>
        <button className="btn btn-primary" onClick={() => setShowAdd(true)}><span className="mi">add</span>Agregar servicio</button>
      </div>
      {services.length === 0 ? <EmptyState icon="home_repair_service" title="Sin servicios" desc="Agrega los servicios que ofreces para recibir órdenes" />
        : <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))',gap:12}}>
            {services.map(s => (
              <div key={s.id} className="card card-body" style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <div><div style={{fontWeight:600}}>{s.service_name}</div><div style={{fontSize:'.8rem',color:'var(--gray)'}}>{s.category_name}</div></div>
                <button className="btn btn-ghost btn-sm" style={{color:'var(--red)'}} onClick={() => del(s.id)}><span className="mi">close</span></button>
              </div>
            ))}
          </div>}
      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Agregar servicio"
        footer={<><button className="btn btn-ghost" onClick={() => setShowAdd(false)}>Cancelar</button><button className="btn btn-primary" onClick={add}>Agregar</button></>}>
        <div className="form-group">
          <label className="form-label">Selecciona el servicio</label>
          <select className="form-input form-select" value={selSvc} onChange={e => setSelSvc(e.target.value)}>
            <option value="">-- Elige uno --</option>
            {catalog.map(s => <option key={s.id} value={s.id}>{s.category_name} → {s.name}</option>)}
          </select>
        </div>
      </Modal>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: KYC
   ═══════════════════════════════════════════════════════════ */
function KYCPage() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const [kycData, setKycData] = useState(null);
  const [uploading, setUploading] = useState({});
  const [verifying, setVerifying] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [previews, setPreviews] = useState({});

  const load = () => apiFetch('/technician/kyc').then(d => setKycData(d)).catch(() => {});
  useEffect(() => { load(); }, []);

  const kycStatus = kycData?.kyc_status || user?.kyc_status || 'pending';
  const docs = kycData?.docs || [];
  const frontDoc = docs.find(d => d.document_type === 'dui_front');
  const backDoc  = docs.find(d => d.document_type === 'dui_back');
  const selfieDoc = docs.find(d => d.document_type === 'selfie');
  const certDoc  = docs.find(d => d.document_type === 'certificate');
  const bothDuiUploaded = !!frontDoc && !!backDoc;
  const duiAiVerified = kycData?.dui_ai_verified || 0;

  const uploadDoc = async (docType, file) => {
    if (!file) return;
    // Show local preview
    const previewUrl = URL.createObjectURL(file);
    setPreviews(p => ({ ...p, [docType]: previewUrl }));
    setUploading(u => ({ ...u, [docType]: true }));
    const fd = new FormData();
    fd.append('document_type', docType);
    fd.append('file', file);
    try {
      await apiUpload('/technician/kyc', fd);
      toast.success('Imagen subida correctamente');
      setAiResult(null); // reset AI result since DUI changed
      await load();
    } catch (err) {
      toast.error(friendlyError(err));
      setPreviews(p => ({ ...p, [docType]: null }));
    } finally { setUploading(u => ({ ...u, [docType]: false })); }
  };

  const runAiVerify = async () => {
    setVerifying(true);
    setAiResult(null);
    try {
      const d = await apiFetch('/technician/kyc/ai-verify', { method: 'POST' });
      setAiResult(d);
      if (d.data?.auto_approved) {
        toast.success('¡DUI verificado automáticamente por IA! ✅');
        await refreshUser();
      } else if (d.manual_review) {
        toast.info('Tu DUI será revisado por nuestro equipo.');
      } else {
        toast.info('Verificación completada, en revisión manual.');
      }
      await load();
    } catch (err) {
      toast.error(friendlyError(err) || 'Error en verificación');
    } finally { setVerifying(false); }
  };

  const statusMap = {
    pending: { label: 'Verificación pendiente', icon: 'pending', cls: 'kyc-pending' },
    under_review: { label: 'En revisión manual', icon: 'manage_search', cls: 'kyc-pending' },
    approved: { label: '¡Verificado!', icon: 'verified_user', cls: 'kyc-approved' },
    rejected: { label: 'Rechazado – vuelve a intentar', icon: 'cancel', cls: 'kyc-rejected' },
  };
  const statusInfo = statusMap[kycStatus] || statusMap.pending;

  const DocBadge = ({ doc }) => {
    if (!doc) return null;
    const cfg = doc.status === 'approved' ? { cls:'badge-green', label:'Aprobado ✓' }
              : doc.status === 'rejected'  ? { cls:'badge-red',   label:'Rechazado' }
              : doc.status === 'under_review' ? { cls:'badge-blue', label:'En revisión' }
              :                              { cls:'badge-yellow', label:'Pendiente' };
    return <span className={`badge ${cfg.cls}`}>{cfg.label}</span>;
  };

  const DuiSideCard = ({ docType, label, hint }) => {
    const doc = docs.find(d => d.document_type === docType);
    const preview = previews[docType];
    const busy = uploading[docType];
    return (
      <div className="dui-side-card">
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
          <div style={{fontWeight:700,fontSize:'.95rem',display:'flex',alignItems:'center',gap:6}}>
            <span className="mi" style={{fontSize:20,color:'var(--primary)'}}>badge</span>{label}
          </div>
          <DocBadge doc={doc} />
        </div>
        <div style={{fontSize:'.8rem',color:'var(--gray)',marginBottom:10}}>{hint}</div>
        {/* Upload area */}
        {(!doc || doc.status === 'rejected') ? (
          <label className="doc-upload-area" style={{cursor: busy ? 'wait' : 'pointer', position:'relative'}}>
            {preview ? (
              <img src={preview} alt="preview" style={{maxHeight:120,borderRadius:8,objectFit:'contain'}} />
            ) : busy ? <Spinner /> : (
              <>
                <span className="mi" style={{fontSize:36,color:'var(--primary-light)'}}>add_photo_alternate</span>
                <div style={{fontWeight:600,marginTop:6}}>Haz clic para subir foto</div>
                <div style={{fontSize:'.78rem',color:'var(--gray)',marginTop:2}}>JPG, PNG · máx 5MB</div>
              </>
            )}
            <input type="file" accept="image/jpeg,image/png,image/webp" style={{display:'none'}}
              onChange={e => e.target.files[0] && uploadDoc(docType, e.target.files[0])} />
          </label>
        ) : (
          <div style={{textAlign:'center',padding:'12px 0'}}>
            {doc.status === 'approved'
              ? <div style={{color:'var(--green)',fontSize:'.9rem',fontWeight:600}}>✅ Imagen aprobada</div>
              : <div style={{color:'var(--navy-light)',fontSize:'.88rem'}}>⏳ En revisión</div>}
            <label style={{marginTop:8,display:'inline-block',cursor:'pointer',fontSize:'.8rem',color:'var(--primary)',textDecoration:'underline'}}>
              Reemplazar imagen
              <input type="file" accept="image/jpeg,image/png,image/webp" style={{display:'none'}}
                onChange={e => e.target.files[0] && uploadDoc(docType, e.target.files[0])} />
            </label>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="page-title">Verificación de Identidad</div>
      <div className="page-sub">Sube tu DUI para ser reconocido como técnico verificado</div>

      {/* Status Banner */}
      <div className={`kyc-status-banner ${statusInfo.cls}`} style={{marginBottom:24}}>
        <div className="kyc-banner-icon"><span className="mi">{statusInfo.icon}</span></div>
        <div style={{flex:1}}>
          <div style={{fontWeight:700,fontSize:'1rem'}}>{statusInfo.label}</div>
          <div style={{fontSize:'.85rem',opacity:.85,marginTop:2}}>
            {kycStatus === 'approved' && '🎉 Tu identidad está verificada. Puedes postular a cualquier trabajo.'}
            {kycStatus === 'under_review' && 'Un miembro del equipo revisará tu DUI y te notificará pronto.'}
            {kycStatus === 'rejected' && 'Vuelve a subir fotos claras de ambos lados de tu DUI.'}
            {kycStatus === 'pending' && 'Sube ambos lados del DUI y presiona "Verificar con IA".'}
          </div>
        </div>
        {kycData?.dui_ai_verified === 1 && (
          <div style={{display:'flex',alignItems:'center',gap:6,background:'var(--green)',color:'#fff',padding:'6px 14px',borderRadius:20,fontWeight:700,fontSize:'.85rem'}}>
            <span className="mi" style={{fontSize:18}}>verified</span>IA Verificado
          </div>
        )}
      </div>

      {/* DUI Upload Section */}
      <div className="card" style={{marginBottom:20}}>
        <div className="card-header">
          <span className="mi" style={{marginRight:8,color:'var(--primary)'}}>badge</span>
          <span className="fw-600">DUI · Documento Único de Identidad</span>
          <span style={{marginLeft:'auto',fontSize:'.8rem',color:'var(--gray)'}}>Ambos lados requeridos</span>
        </div>
        <div className="card-body">
          <div style={{background:'#f0f9ff',border:'1px solid #bae6fd',borderRadius:10,padding:'10px 14px',marginBottom:16,fontSize:'.85rem',color:'#0369a1',display:'flex',gap:10,alignItems:'flex-start'}}>
            <span className="mi" style={{color:'#0ea5e9',marginTop:1}}>info</span>
            <div>El DUI es el documento oficial de identidad de El Salvador. Sube una foto clara y legible de <strong>ambos lados</strong>. La IA extraerá tu nombre, número y fecha de nacimiento automáticamente.</div>
          </div>
          <div className="dui-sides-grid">
            <DuiSideCard
              docType="dui_front"
              label="Cara frontal"
              hint="Contiene tu foto, nombre completo y número de DUI"
            />
            <DuiSideCard
              docType="dui_back"
              label="Cara posterior"
              hint="Contiene tu dirección y código de barras"
            />
          </div>

          {/* AI Verify Button */}
          {bothDuiUploaded && kycStatus !== 'approved' && (
            <div style={{marginTop:20,textAlign:'center'}}>
              <button
                className="btn btn-primary"
                style={{gap:10,fontSize:'1rem',padding:'12px 32px',borderRadius:12}}
                onClick={runAiVerify}
                disabled={verifying}
              >
                {verifying ? (
                  <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:6}}>
                    <div style={{display:'flex',alignItems:'center',gap:8}}><Spinner />&nbsp;<strong>Leyendo tu DUI con OCR…</strong></div>
                    <div style={{fontSize:'.77rem',color:'rgba(255,255,255,.7)'}}>Esto puede tardar 20–40 segundos. No cierres la página.</div>
                  </div>
                ) : (
                  <><span className="mi">document_scanner</span>Verificar DUI (OCR Real)</>
                )}
              </button>
              <div style={{fontSize:'.8rem',color:'var(--gray)',marginTop:8}}>
                Lectura OCR real de la imagen · Extrae tu número, nombre y fechas directamente del documento
              </div>
            </div>
          )}

          {!bothDuiUploaded && (
            <div style={{textAlign:'center',color:'var(--gray)',fontSize:'.85rem',marginTop:16}}>
              <span className="mi" style={{fontSize:18,verticalAlign:'middle',marginRight:4}}>arrow_upward</span>
              Sube ambas caras del DUI para habilitar la verificación automática
            </div>
          )}
        </div>
      </div>

      {/* AI Result Card */}
      {aiResult && aiResult.data && (
        <div className={`card`} style={{marginBottom:20,border:`2px solid ${aiResult.data.auto_approved ? 'var(--green)' : '#f59e0b'}`}}>
          <div className="card-header" style={{background: aiResult.data.auto_approved ? 'var(--green-light)' : '#fffbeb'}}>
            <span className="mi" style={{marginRight:8,color: aiResult.data.auto_approved ? 'var(--green)' : '#f59e0b'}}>
              {aiResult.data.auto_approved ? 'verified_user' : 'manage_search'}
            </span>
            <span className="fw-600">
              {aiResult.data.auto_approved ? '¡DUI verificado por OCR!' : 'Revisión adicional requerida'}
            </span>
            <span style={{marginLeft:'auto',fontSize:'.82rem',color:'var(--gray)'}}>
              Confianza: {Math.round((aiResult.data.confidence||0) * 100)}% · {aiResult.data.engine === 'gpt4o' ? 'GPT-4o Vision' : 'OCR local'}
            </span>
          </div>
          <div className="card-body">
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:16}}>
              {[
                { icon:'badge', label:'Número de DUI', value: aiResult.data.dui_number },
                { icon:'person', label:'Nombre extraído', value: aiResult.data.full_name },
                { icon:'cake', label:'Fecha de nacimiento', value: aiResult.data.date_of_birth },
                { icon:'event', label:'Vence', value: aiResult.data.expiry_date },
              ].map(f => (
                <div key={f.label} style={{background:'var(--light)',borderRadius:10,padding:'12px 14px'}}>
                  <div style={{fontSize:'.75rem',color:'var(--gray)',display:'flex',alignItems:'center',gap:4,marginBottom:4}}>
                    <span className="mi" style={{fontSize:14}}>{f.icon}</span>{f.label}
                  </div>
                  <div style={{fontWeight:700,fontSize:'1rem',color:'var(--navy)'}}>{f.value || '—'}</div>
                </div>
              ))}
            </div>
            {aiResult.data.notes && (
              <div style={{marginTop:12,fontSize:'.82rem',color:'#92400e',background:'#fef3c7',padding:'8px 12px',borderRadius:8}}>
                <span className="mi" style={{fontSize:14,verticalAlign:'middle',marginRight:4}}>warning</span>
                {aiResult.data.notes}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Extracted DUI data from DB (persistent) */}
      {kycData?.dui_number && !aiResult && (
        <div className="card" style={{marginBottom:20}}>
          <div className="card-header">
            <span className="mi" style={{marginRight:8,color:'var(--green)'}}>fact_check</span>
            <span className="fw-600">Datos extraídos del DUI</span>
          </div>
          <div className="card-body">
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:16}}>
              {[
                { icon:'badge', label:'Número de DUI', value: kycData.dui_number },
                { icon:'person', label:'Nombre extraído', value: kycData.dui_name_extracted },
                { icon:'cake', label:'Fecha de nacimiento', value: kycData.dui_dob },
                { icon:'event', label:'Vence', value: kycData.dui_expiry },
              ].map(f => (
                <div key={f.label} style={{background:'var(--light)',borderRadius:10,padding:'12px 14px'}}>
                  <div style={{fontSize:'.75rem',color:'var(--gray)',display:'flex',alignItems:'center',gap:4,marginBottom:4}}>
                    <span className="mi" style={{fontSize:14}}>{f.icon}</span>{f.label}
                  </div>
                  <div style={{fontWeight:700,fontSize:'1rem',color:'var(--navy)'}}>{f.value || '—'}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Additional documents */}
      <div className="card" style={{marginBottom:20}}>
        <div className="card-header">
          <span className="mi" style={{marginRight:8,color:'var(--primary)'}}>folder_open</span>
          <span className="fw-600">Documentos adicionales</span>
          <span style={{marginLeft:'auto',fontSize:'.8rem',color:'var(--gray)'}}>Opcionales pero recomendados</span>
        </div>
        <div className="card-body" style={{display:'flex',flexDirection:'column',gap:14}}>
          {[
            { docType:'selfie', doc: selfieDoc, icon:'face', label:'Selfie sosteniendo tu DUI', hint:'Foto tuya con el DUI en mano para confirmar identidad', accept:'image/jpeg,image/png,image/webp' },
            { docType:'certificate', doc: certDoc, icon:'workspace_premium', label:'Certificado de competencia', hint:'Diploma, certificación o carnet de gremio (opcional)', accept:'image/jpeg,image/png,application/pdf' },
          ].map(({ docType, doc, icon, label, hint, accept }) => (
            <div key={docType} className="doc-upload-card">
              <div className="doc-upload-head">
                <div className="doc-type-title"><span className="mi">{icon}</span>{label}</div>
                <DocBadge doc={doc} />
              </div>
              <div style={{fontSize:'.8rem',color:'var(--gray)',marginBottom:8}}>{hint}</div>
              {(!doc || doc.status === 'rejected') ? (
                <label className="doc-upload-area" style={{cursor: uploading[docType] ? 'wait' : 'pointer'}}>
                  {uploading[docType] ? <Spinner /> : <>
                    <span className="mi">cloud_upload</span>
                    <div style={{fontWeight:600,marginBottom:4}}>Subir archivo</div>
                    <div style={{fontSize:'.78rem',color:'var(--gray)'}}>JPG, PNG{accept.includes('pdf')?', PDF':''} · máx 5MB</div>
                  </>}
                  <input type="file" accept={accept} style={{display:'none'}}
                    onChange={e => e.target.files[0] && uploadDoc(docType, e.target.files[0])} />
                </label>
              ) : (
                <div style={{padding:'10px 0',fontSize:'.88rem',color:'var(--gray)',display:'flex',alignItems:'center',gap:8}}>
                  {doc.status === 'approved' ? '✅ Aprobado' : '⏳ Esperando revisión'}
                  <label style={{marginLeft:12,cursor:'pointer',fontSize:'.8rem',color:'var(--primary)',textDecoration:'underline'}}>
                    Reemplazar<input type="file" accept={accept} style={{display:'none'}} onChange={e => e.target.files[0] && uploadDoc(docType, e.target.files[0])} />
                  </label>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TECHNICIAN: MEDALS
   ═══════════════════════════════════════════════════════════ */
function MedalsPage() {
  const [medals, setMedals] = useState([]);
  const MEDAL_META = {
    primer_servicio: { name:'Primer servicio', icon:'⭐', desc:'Completa tu primer trabajo', target:1 },
    cinco_servicios: { name:'5 servicios', icon:'🌟', desc:'Completa 5 trabajos', target:5 },
    diez_servicios: { name:'10 servicios', icon:'💫', desc:'Completa 10 trabajos', target:10 },
    veinte_servicios: { name:'20 servicios', icon:'🏆', desc:'Completa 20 trabajos', target:20 },
    cinco_estrellas: { name:'5 estrellas', icon:'⭐️', desc:'Recibe 5 calificaciones de 5 estrellas', target:5 },
    kyc_verificado: { name:'KYC verificado', icon:'🛡️', desc:'Completa la verificación de identidad', target:1 },
  };

  useEffect(() => {
    apiFetch('/technician/medals').then(d => setMedals(d.medals||[])).catch(()=>{});
  }, []);

  const allMedals = Object.entries(MEDAL_META).map(([key, meta]) => {
    const obtained = medals.find(m => m.medal_type === key);
    return { key, ...meta, obtained: !!obtained, obtained_at: obtained?.obtained_at };
  });

  return (
    <div>
      <div className="page-title">Mis medallas</div>
      <div className="page-sub">{medals.length} de {allMedals.length} medallas obtenidas</div>
      <div className="medals-grid">
        {allMedals.map(m => (
          <div key={m.key} className={`medal-card ${m.obtained ? 'obtained' : ''}`}>
            <div className="medal-icon-ring" style={{fontSize:'2.2rem'}}>{m.icon}</div>
            <div className="medal-name">{m.name}</div>
            <div style={{fontSize:'.8rem',color:'var(--gray)',marginBottom:8}}>{m.desc}</div>
            {m.obtained
              ? <div style={{fontSize:'.78rem',color:'var(--green)'}}><span className="mi" style={{fontSize:14}}>check_circle</span> {fmtDate(m.obtained_at)}</div>
              : <div style={{fontSize:'.78rem',color:'var(--gray-light)'}}>No obtenida</div>}
          </div>
        ))}
      </div>
    </div>
  );
}


/* ═══════════════════════════════════════════════════════════
   ADMIN: DASHBOARD
   ═══════════════════════════════════════════════════════════ */
/* ═══════════════════════════════════════════════════════════
   ADMIN: TECHNICIAN MAP (Leaflet)
   ═══════════════════════════════════════════════════════════ */
// Fix Leaflet default marker icons broken by bundlers
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const AVAIL_COLOR = { disponible: '#10b981', ocupado: '#f97316', no_disponible: '#94a3b8' };
const AVAIL_LABEL = { disponible: 'Disponible', ocupado: 'Ocupado', no_disponible: 'No disponible' };

function TechnicianMap({ technicians }) {
  const containerRef = useRef(null);
  const mapRef       = useRef(null);
  const markersRef   = useRef([]);

  // Init map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { scrollWheelZoom: false }).setView([13.7942, -88.8965], 8);
    mapRef.current = map;
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 18,
    }).addTo(map);
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  // Update markers when data changes
  useEffect(() => {
    if (!mapRef.current || !technicians) return;
    markersRef.current.forEach(m => m.remove());
    markersRef.current = [];
    technicians.forEach(t => {
      if (!t.latitude || !t.longitude) return;
      const color = AVAIL_COLOR[t.availability_status] || '#94a3b8';
      const marker = L.circleMarker([t.latitude, t.longitude], {
        radius: 10, fillColor: color, color: '#fff',
        weight: 2, opacity: 1, fillOpacity: 0.9,
      }).addTo(mapRef.current);
      let specs = [];
      try { specs = JSON.parse(t.specialties || '[]'); } catch {}
      marker.bindPopup(`
        <div style="min-width:180px;font-family:system-ui,sans-serif">
          <div style="font-weight:700;font-size:.95rem;margin-bottom:4px">${t.full_name}</div>
          <div style="color:${color};font-size:.8rem;font-weight:600;margin-bottom:6px">
            ● ${AVAIL_LABEL[t.availability_status] || t.availability_status}
          </div>
          ${specs.length ? `<div style="font-size:.8rem;margin-bottom:4px">🔧 ${specs.join(', ')}</div>` : ''}
          <div style="font-size:.8rem;color:#555">📍 ${t.city}, ${t.department}</div>
          <div style="font-size:.8rem;color:#555">⭐ ${Number(t.average_rating||0).toFixed(1)} · ${t.completed_orders||0} trabajos</div>
        </div>
      `);
      markersRef.current.push(marker);
    });
  }, [technicians]);

  return (
    <div>
      <div ref={containerRef} style={{ height: 430, width: '100%', borderRadius: 12, zIndex: 0 }} />
      <div style={{ display:'flex', gap:16, marginTop:10, flexWrap:'wrap' }}>
        {Object.entries(AVAIL_COLOR).map(([k, c]) => (
          <div key={k} style={{ display:'flex', alignItems:'center', gap:6, fontSize:'.82rem' }}>
            <div style={{ width:12, height:12, borderRadius:'50%', background:c, border:'2px solid #fff', boxShadow:'0 0 0 1px '+c }} />
            {AVAIL_LABEL[k]} ({technicians?.filter(t => t.availability_status===k).length || 0})
          </div>
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ADMIN: DASHBOARD
   ═══════════════════════════════════════════════════════════ */
function AdminDashboard() {
  const [data,  setData]  = useState(null);
  const [techs, setTechs] = useState([]);
  const [mapTab, setMapTab] = useState('all');
  const [missedSearches, setMissedSearches] = useState([]);

  useEffect(() => {
    apiFetch('/admin/stats').then(d => setData(d.data)).catch(() => {});
    apiFetch('/admin/technicians/map').then(d => setTechs(d.data || [])).catch(() => {});
    apiFetch('/admin/missed-searches').then(d => setMissedSearches(d.data || [])).catch(() => {});
  }, []);

  const PIE_COLORS  = ['#1a56db','#10b981','#f97316','#ef4444','#8b5cf6','#06b6d4','#84cc16','#eab308'];
  const AVAIL_COLORS = ['#10b981','#f97316','#94a3b8'];

  // Build monthly trend data with labels
  const trendData = (data?.ordersTrend || []).map(r => {
    const [y, m] = (r.month || '').split('-');
    const label = m ? new Date(Number(y), Number(m)-1).toLocaleDateString('es-SV', { month:'short' }) : r.month;
    return { month: label, órdenes: r.count };
  });

  const categoryData  = (data?.ordersByCategory || []).map(r => ({ name: r.name, órdenes: r.count }));
  const statusPieData = (data?.ordersByStatus   || []).map(r => ({ name: STATUS_LABELS[r.status] || r.status, value: r.count }));
  const availPieData  = (data?.techByAvailability || []).map(r => ({ name: AVAIL_LABEL[r.availability_status] || r.availability_status, value: r.count }));

  const filteredTechs = mapTab === 'all'
    ? techs
    : techs.filter(t => t.availability_status === mapTab);

  const kpis = data ? [
    { icon:'people',          label:'Usuarios totales',   value: data.totalUsers,       cls:'kpi-icon-blue',   sub: `+${data.newUsers30} este mes` },
    { icon:'engineering',     label:'Técnicos registrados', value: data.totalTechs,     cls:'kpi-icon-orange', sub: `${data.availTechs} disponibles` },
    { icon:'person',          label:'Clientes',            value: data.totalClients,    cls:'kpi-icon-green',  sub: 'usuarios activos' },
    { icon:'receipt_long',    label:'Órdenes totales',     value: data.totalOrders,     cls:'kpi-icon-blue',   sub: `${data.openOrders} abiertas` },
    { icon:'check_circle',    label:'Completadas',         value: data.completedOrders, cls:'kpi-icon-green',  sub: 'servicios finalizados' },
    { icon:'pending_actions', label:'KYC pendientes',      value: data.pendingKyc,      cls:'kpi-icon-gray',   sub: 'por revisar' },
  ] : [];

  return (
    <div>
      <div className="page-title">Dashboard Admin</div>
      <div className="page-sub">Visión general de la plataforma ConfiaWork</div>

      {/* KPI Cards */}
      <div className="kpi-grid" style={{ gridTemplateColumns:'repeat(auto-fill,minmax(170px,1fr))' }}>
        {kpis.map(k => (
          <div key={k.label} className="kpi-card">
            <div className={`kpi-icon ${k.cls}`}><span className="mi">{k.icon}</span></div>
            <div>
              <div className="kpi-value">{k.value ?? '—'}</div>
              <div className="kpi-label">{k.label}</div>
              {k.sub && <div style={{ fontSize:'.72rem', color:'var(--gray)', marginTop:2 }}>{k.sub}</div>}
            </div>
          </div>
        ))}
      </div>

      {/* Charts Row 1: Trend + Category Bar */}
      {data && (
        <div className="charts-grid" style={{ gridTemplateColumns:'1fr 1fr', gap:20, marginBottom:20 }}>
          <div className="card">
            <div className="card-header"><span className="fw-600">📈 Tendencia de órdenes (6 meses)</span></div>
            <div className="card-body" style={{ height:240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData}>
                  <defs>
                    <linearGradient id="colorOrdenes" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor="#1a56db" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#1a56db" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="month" tick={{ fontSize:12 }} />
                  <YAxis tick={{ fontSize:12 }} allowDecimals={false} />
                  <Tooltip />
                  <Area type="monotone" dataKey="órdenes" stroke="#1a56db" strokeWidth={2}
                    fill="url(#colorOrdenes)" dot={{ r:4, fill:'#1a56db' }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><span className="fw-600">📊 Órdenes por categoría</span></div>
            <div className="card-body" style={{ height:240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryData} layout="vertical" margin={{ left:60 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis type="number" tick={{ fontSize:11 }} allowDecimals={false} />
                  <YAxis type="category" dataKey="name" tick={{ fontSize:11 }} width={60} />
                  <Tooltip />
                  <Bar dataKey="órdenes" radius={[0,4,4,0]}>
                    {categoryData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Charts Row 2: Status Pie + Availability Pie */}
      {data && (
        <div className="charts-grid" style={{ gridTemplateColumns:'1fr 1fr', gap:20, marginBottom:20 }}>
          <div className="card">
            <div className="card-header"><span className="fw-600">🔵 Órdenes por estado</span></div>
            <div className="card-body" style={{ height:240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={statusPieData} dataKey="value" cx="50%" cy="50%"
                    outerRadius={80} label={({ name, value }) => `${name}: ${value}`}>
                    {statusPieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><span className="fw-600">👷 Disponibilidad de técnicos</span></div>
            <div className="card-body" style={{ height:240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={availPieData} dataKey="value" cx="50%" cy="50%"
                    innerRadius={50} outerRadius={85}
                    label={({ name, value }) => `${name}: ${value}`}>
                    {availPieData.map((_, i) => <Cell key={i} fill={AVAIL_COLORS[i % AVAIL_COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Leaflet Map */}
      <div className="card" style={{ marginBottom:20 }}>
        <div className="card-header" style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:8 }}>
          <span className="fw-600">🗺️ Mapa de profesionales — El Salvador</span>
          <div style={{ display:'flex', gap:6 }}>
            {[['all','Todos'],['disponible','Disponibles'],['ocupado','Ocupados'],['no_disponible','No disponibles']].map(([k, l]) => (
              <button key={k}
                className={`btn btn-sm ${mapTab === k ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setMapTab(k)}
                style={{ fontSize:'.75rem', padding:'3px 10px' }}>{l}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body" style={{ padding:0, overflow:'hidden', borderRadius:'0 0 12px 12px' }}>
          <TechnicianMap technicians={filteredTechs} />
        </div>
      </div>

      {/* Top Technicians Table */}
      {data?.topTechs?.length > 0 && (
        <div className="card" style={{ marginBottom:20 }}>
          <div className="card-header"><span className="fw-600">🏅 Top técnicos por trabajos completados</span></div>
          <div style={{ overflowX:'auto' }}>
            <table className="data-table">
              <thead><tr><th>Técnico</th><th>Ciudad</th><th>Completados</th><th>Calificación</th><th>Membresía</th></tr></thead>
              <tbody>
                {data.topTechs.map(t => (
                  <tr key={t.id}>
                    <td style={{ fontWeight:600 }}>{t.full_name}</td>
                    <td style={{ color:'var(--gray)', fontSize:'.85rem' }}>{t.city}</td>
                    <td><span className="badge badge-green">{t.completed_orders}</span></td>
                    <td><Stars value={Math.round(t.average_rating)} /> <span style={{ fontSize:'.8rem', marginLeft:4 }}>{Number(t.average_rating||0).toFixed(1)}</span></td>
                    <td><MembershipBadge level={t.membership_level} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Missed Searches TOP 5 */}
      {missedSearches.length > 0 && (
        <div className="card" style={{ marginBottom:20 }}>
          <div className="card-header" style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            <span className="fw-600">🔍 TOP servicios no encontrados</span>
            <span style={{ fontSize:'.78rem', color:'var(--gray)' }}>Oportunidades de expansión</span>
          </div>
          <div className="card-body" style={{ padding:'8px 0' }}>
            {missedSearches.slice(0,5).map((s, i) => (
              <div key={s.term} style={{ display:'flex', alignItems:'center', gap:12, padding:'10px 20px', borderBottom: i < 4 ? '1px solid var(--border)' : 'none' }}>
                <div style={{ width:28, height:28, borderRadius:'50%', background: i===0?'#FCD34D':i===1?'#D1D5DB':i===2?'#CD7F32':'#E5E7EB', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:800, fontSize:'.78rem', color: i<3?'#1a1d3d':'#6b7280', flexShrink:0 }}>
                  #{i+1}
                </div>
                <div style={{ flex:1, fontWeight:600, color:'#1a1d3d', textTransform:'capitalize' }}>{s.term}</div>
                <div style={{ display:'flex', alignItems:'center', gap:4, background:'#FEF3C7', color:'#92400E', borderRadius:20, padding:'3px 10px', fontSize:'.78rem', fontWeight:700 }}>
                  <span className="mi" style={{ fontSize:14 }}>search</span>{s.count} búsqueda{s.count!==1?'s':''}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Orders */}
      {data?.recentOrders?.length > 0 && (
        <div className="card">
          <div className="card-header"><span className="fw-600">🕐 Órdenes recientes</span></div>
          <div style={{ overflowX:'auto' }}>
            <table className="data-table">
              <thead><tr><th>#</th><th>Cliente</th><th>Categoría</th><th>Estado</th><th>Fecha</th></tr></thead>
              <tbody>
                {data.recentOrders.map(o => (
                  <tr key={o.id}>
                    <td style={{ color:'var(--gray)', fontSize:'.78rem' }}>{o.order_number}</td>
                    <td>{o.client_name || '—'}</td>
                    <td style={{ fontSize:'.85rem' }}>{o.category_name || '—'}</td>
                    <td><StatusBadge status={o.status} /></td>
                    <td style={{ fontSize:'.82rem', color:'var(--gray)' }}>{fmtDate(o.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ADMIN: USERS
   ═══════════════════════════════════════════════════════════ */
function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [editUser, setEditUser] = useState(null);
  const toast = useToast();
  const { impersonate } = useAuth();

  useEffect(() => { apiFetch('/admin/users').then(d => setUsers(d.data||[])).catch(()=>{}); }, []);

  const update = async () => {
    try {
      await apiFetch(`/admin/users/${editUser.id}`, { method:'PATCH', body:{ status: editUser.status, role: editUser.role } });
      toast.success('Usuario actualizado');
      setEditUser(null);
      apiFetch('/admin/users').then(d => setUsers(d.data||[]));
    } catch (err) { toast.error(friendlyError(err)); }
  };

  const filtered = users.filter(u => {
    const matchRole = filter === 'all' || u.role === filter;
    const matchSearch = !search || (u.full_name||'').toLowerCase().includes(search.toLowerCase()) || (u.email||'').toLowerCase().includes(search.toLowerCase());
    return matchRole && matchSearch;
  });

  return (
    <div>
      <div className="page-title">Gestión de usuarios</div>
      <div className="admin-table-filters">
        <div className="filter-tabs">{['all','client','technician','admin'].map(r => <div key={r} className={`filter-tab ${filter===r?'active':''}`} onClick={() => setFilter(r)}>{r==='all'?'Todos':r==='client'?'Clientes':r==='technician'?'Técnicos':'Admins'}</div>)}</div>
        <input className="form-input" style={{maxWidth:220}} placeholder="Buscar nombre o email..." value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead><tr><th>Usuario</th><th>Rol</th><th>Estado</th><th>Registro</th><th></th></tr></thead>
          <tbody>
            {filtered.map(u => (
              <tr key={u.id}>
                <td><div style={{fontWeight:600}}>{u.full_name||'—'}</div><div style={{fontSize:'.78rem',color:'var(--gray)'}}>{u.email}</div></td>
                <td><span className={`badge ${u.role==='admin'?'badge-blue':u.role==='technician'?'badge-orange':'badge-gray'}`}>{u.role}</span></td>
                <td><span className={`badge ${u.status==='active'?'badge-green':u.status==='suspended'?'badge-red':'badge-yellow'}`}>{u.status}</span></td>
                <td>{fmtDate(u.created_at)}</td>
                <td style={{display:'flex',gap:6,flexWrap:'wrap'}}>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditUser({...u})}>Editar</button>
                  {u.role !== 'admin' && (
                    <button
                      className="btn btn-sm"
                      style={{background:'#7C3AED',color:'#fff',border:'none',display:'flex',alignItems:'center',gap:4}}
                      onClick={() => impersonate(u.id, u.full_name || u.email)}
                      title="Iniciar sesión como este usuario"
                    >
                      <span className="mi" style={{fontSize:15}}>swap_horiz</span>
                      Iniciar como
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Modal open={!!editUser} onClose={() => setEditUser(null)} title="Editar usuario"
        footer={<><button className="btn btn-ghost" onClick={() => setEditUser(null)}>Cancelar</button><button className="btn btn-primary" onClick={update}>Guardar</button></>}>
        {editUser && <>
          <div style={{marginBottom:12}}><strong>{editUser.full_name}</strong> · {editUser.email}</div>
          <div className="form-group"><label className="form-label">Rol</label>
            <select className="form-input form-select" value={editUser.role} onChange={e => setEditUser(u=>({...u,role:e.target.value}))}>
              <option value="client">client</option><option value="technician">technician</option><option value="admin">admin</option>
            </select>
          </div>
          <div className="form-group"><label className="form-label">Estado</label>
            <select className="form-input form-select" value={editUser.status} onChange={e => setEditUser(u=>({...u,status:e.target.value}))}>
              <option value="active">active</option><option value="suspended">suspended</option><option value="pending">pending</option>
            </select>
          </div>
        </>}
      </Modal>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ADMIN: ORDERS
   ═══════════════════════════════════════════════════════════ */
function AdminOrders() {
  const [orders, setOrders] = useState([]);
  const [filter, setFilter] = useState('all');
  useEffect(() => { apiFetch('/admin/orders').then(d => setOrders(d.orders||[])).catch(()=>{}); }, []);
  const filtered = filter==='all' ? orders : orders.filter(o => o.status===filter);

  return (
    <div>
      <div className="page-title">Órdenes</div>
      <div className="filter-tabs" style={{marginBottom:16}}>
        {['all','open','assigned','in_progress','completed','cancelled','disputed'].map(s => (
          <div key={s} className={`filter-tab ${filter===s?'active':''}`} onClick={() => setFilter(s)}>{s==='all'?'Todas':STATUS_LABELS[s]||s}</div>
        ))}
      </div>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead><tr><th>#</th><th>Servicio</th><th>Cliente</th><th>Estado</th><th>Prioridad</th><th>Fecha</th></tr></thead>
          <tbody>
            {filtered.map(o => (
              <tr key={o.id}>
                <td style={{color:'var(--gray)',fontSize:'.8rem'}}>#{o.id}</td>
                <td><div style={{fontWeight:600}}>{o.title||o.service_name}</div><div style={{fontSize:'.78rem',color:'var(--gray)'}}>{o.category_name}</div></td>
                <td>{o.client_name||'—'}</td>
                <td><StatusBadge status={o.status} /></td>
                <td><span className={`badge ${o.priority==='urgent'?'badge-red':o.priority==='high'?'badge-orange':'badge-gray'}`}>{PRIORITY_LABELS[o.priority]||o.priority}</span></td>
                <td>{fmtDate(o.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ADMIN: KYC QUEUE
   ═══════════════════════════════════════════════════════════ */
function AdminKYCQueue() {
  const [queue, setQueue] = useState([]);
  const [viewImg, setViewImg] = useState(null); // URL to preview
  const [rejectModal, setRejectModal] = useState(null); // { id }
  const [rejectReason, setRejectReason] = useState('');
  const toast = useToast();

  const load = () => apiFetch('/admin/kyc-queue').then(d => setQueue(d.data||[])).catch(()=>{});
  useEffect(() => { load(); }, []);

  const decide = async (id, status, rejection_reason='') => {
    try {
      await apiFetch(`/admin/kyc/${id}`, { method:'PATCH', body:{ status, rejection_reason } });
      toast.success(status==='approved' ? '✅ Documento aprobado' : '❌ Documento rechazado');
      load();
    } catch (err) { toast.error(friendlyError(err)); }
  };

  const openReject = (id) => { setRejectModal({ id }); setRejectReason(''); };
  const submitReject = () => {
    if (!rejectReason.trim()) { toast.error('Escribe el motivo del rechazo'); return; }
    decide(rejectModal.id, 'rejected', rejectReason.trim());
    setRejectModal(null);
  };

  // Group docs by technician
  const byTech = queue.reduce((acc, d) => {
    const key = d.technician_id;
    if (!acc[key]) acc[key] = { tech_name: d.tech_name, tech_email: d.tech_email, tech_kyc_status: d.tech_kyc_status, docs: [] };
    acc[key].docs.push(d);
    return acc;
  }, {});

  const statusBadge = (s) => {
    if (s === 'approved')     return <span className="badge badge-green">Aprobado ✓</span>;
    if (s === 'rejected')     return <span className="badge badge-red">Rechazado</span>;
    if (s === 'under_review') return <span className="badge badge-blue">En revisión</span>;
    return <span className="badge badge-yellow">Pendiente</span>;
  };

  const kycStatusBadge = (s) => {
    if (s === 'approved')     return <span className="badge badge-green">Verificado</span>;
    if (s === 'rejected')     return <span className="badge badge-red">Rechazado</span>;
    if (s === 'under_review') return <span className="badge badge-blue">En revisión</span>;
    return <span className="badge badge-yellow">Pendiente</span>;
  };

  const docTypeLabel = (t) => ({
    dui_front: 'DUI — Cara frontal',
    dui_back:  'DUI — Cara posterior',
    selfie:    'Selfie con DUI',
    certificate: 'Certificado',
  })[t] || t;

  const imgUrl = (filePath) => `/uploads/${filePath}`;

  const pendingCount = queue.filter(d => d.status === 'pending' || d.status === 'under_review').length;

  return (
    <div>
      <div className="page-title">Cola KYC</div>
      <div className="page-sub">
        {pendingCount > 0
          ? `${pendingCount} documento${pendingCount!==1?'s':''} pendiente${pendingCount!==1?'s':''} de revisión`
          : 'No hay documentos pendientes de revisión'}
      </div>

      {queue.length === 0
        ? <EmptyState icon="task_alt" title="Cola vacía" desc="Todos los documentos han sido revisados" />
        : Object.entries(byTech).map(([techId, group]) => (
          <div key={techId} style={{background:'#fff',border:'1.5px solid #e8eaf6',borderRadius:16,marginBottom:20,overflow:'hidden'}}>
            {/* Tech header */}
            <div style={{background:'linear-gradient(135deg,#1665c0,#283593)',padding:'14px 20px',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
              <div style={{display:'flex',alignItems:'center',gap:10}}>
                <div style={{width:36,height:36,borderRadius:'50%',background:'rgba(255,255,255,.25)',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',fontWeight:700,fontSize:'1rem'}}>
                  {(group.tech_name||'T')[0]}
                </div>
                <div>
                  <div style={{color:'#fff',fontWeight:700,fontSize:'.95rem'}}>{group.tech_name}</div>
                  <div style={{color:'rgba(255,255,255,.7)',fontSize:'.78rem'}}>{group.tech_email}</div>
                </div>
              </div>
              {kycStatusBadge(group.tech_kyc_status)}
            </div>
            {/* Documents */}
            <div style={{padding:'16px 20px',display:'grid',gap:12}}>
              {group.docs.map(d => (
                <div key={d.id} style={{border:'1px solid #e0e0e0',borderRadius:12,padding:'12px 16px',display:'flex',alignItems:'center',gap:14,flexWrap:'wrap'}}>
                  <span className="mi" style={{color:'var(--primary)',fontSize:22,flexShrink:0}}>badge</span>
                  <div style={{flex:1,minWidth:120}}>
                    <div style={{fontWeight:600,fontSize:'.88rem',marginBottom:2}}>{docTypeLabel(d.document_type)}</div>
                    <div style={{fontSize:'.75rem',color:'var(--gray)'}}>{timeAgo(d.created_at)}</div>
                    {d.rejection_reason && <div style={{fontSize:'.75rem',color:'var(--red)',marginTop:2}}>Motivo: {d.rejection_reason}</div>}
                  </div>
                  {statusBadge(d.status)}
                  <button className="btn btn-ghost btn-sm" onClick={() => setViewImg(imgUrl(d.file_path))} style={{color:'var(--primary)'}}>
                    <span className="mi" style={{fontSize:16}}>visibility</span> Ver
                  </button>
                  {(d.status === 'pending' || d.status === 'under_review') && (
                    <>
                      <button className="btn btn-primary btn-sm" onClick={() => decide(d.id,'approved')}>
                        <span className="mi">check</span>Aprobar
                      </button>
                      <button className="btn btn-danger btn-sm" onClick={() => openReject(d.id)}>
                        <span className="mi">close</span>Rechazar
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}

      {/* Image preview modal */}
      {viewImg && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.75)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center',padding:16}} onClick={() => setViewImg(null)}>
          <div style={{position:'relative',maxWidth:'90vw',maxHeight:'90vh'}} onClick={e => e.stopPropagation()}>
            <img src={viewImg} alt="DUI" style={{maxWidth:'100%',maxHeight:'85vh',borderRadius:12,objectFit:'contain',boxShadow:'0 8px 32px rgba(0,0,0,.5)'}} />
            <button onClick={() => setViewImg(null)} style={{position:'absolute',top:-12,right:-12,background:'#fff',border:'none',borderRadius:'50%',width:32,height:32,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',boxShadow:'0 2px 8px rgba(0,0,0,.3)'}}>
              <span className="mi" style={{fontSize:20}}>close</span>
            </button>
          </div>
        </div>
      )}

      {/* Reject reason modal */}
      {rejectModal && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.5)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center',padding:16}}>
          <div style={{background:'#fff',borderRadius:16,padding:24,width:'100%',maxWidth:420,boxShadow:'0 8px 32px rgba(0,0,0,.2)'}}>
            <div style={{fontWeight:700,fontSize:'1.05rem',marginBottom:12}}>Motivo del rechazo</div>
            <textarea
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              placeholder="Ej: La imagen está borrosa, no se puede leer el número de DUI..."
              rows={4}
              style={{width:'100%',border:'1.5px solid #e0e0e0',borderRadius:10,padding:'10px 12px',fontSize:'.88rem',resize:'vertical',outline:'none',boxSizing:'border-box'}}
            />
            <div style={{display:'flex',gap:10,marginTop:14,justifyContent:'flex-end'}}>
              <button className="btn btn-ghost btn-sm" onClick={() => setRejectModal(null)}>Cancelar</button>
              <button className="btn btn-danger btn-sm" onClick={submitReject}><span className="mi">close</span>Confirmar rechazo</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ADMIN: CATALOG (Categories + Services)
   ═══════════════════════════════════════════════════════════ */
function AdminCatalog() {
  const [tab, setTab] = useState('categories');
  const [cats, setCats] = useState([]);
  const [svcs, setSvcs] = useState([]);
  const [showCat, setShowCat] = useState(false);
  const [showSvc, setShowSvc] = useState(false);
  const [catForm, setCatForm] = useState({ name:'', description:'', icon:'build', color:'#1a56db' });
  const [svcForm, setSvcForm] = useState({ category_id:'', name:'', description:'', base_price_min:'', base_price_max:'' });
  const toast = useToast();
  const setCF = (k,v) => setCatForm(f=>({...f,[k]:v}));
  const setSF = (k,v) => setSvcForm(f=>({...f,[k]:v}));

  const loadCats = () => apiFetch('/admin/categories').then(d => setCats(d.categories||[])).catch(()=>{});
  const loadSvcs = () => apiFetch('/admin/services').then(d => setSvcs(d.services||[])).catch(()=>{});
  useEffect(() => { loadCats(); loadSvcs(); }, []);

  const saveCat = async () => {
    try { await apiFetch('/admin/categories', { method:'POST', body: catForm }); toast.success('Categoría creada'); setShowCat(false); loadCats(); } catch (err) { toast.error(friendlyError(err)); }
  };
  const saveSvc = async () => {
    try { await apiFetch('/admin/services', { method:'POST', body: svcForm }); toast.success('Servicio creado'); setShowSvc(false); loadSvcs(); } catch (err) { toast.error(friendlyError(err)); }
  };
  const delCat = async (id) => { try { await apiFetch(`/admin/categories/${id}`, {method:'DELETE'}); loadCats(); } catch (err) { toast.error(friendlyError(err)); } };
  const delSvc = async (id) => { try { await apiFetch(`/admin/services/${id}`, {method:'DELETE'}); loadSvcs(); } catch (err) { toast.error(friendlyError(err)); } };

  return (
    <div>
      <div className="page-title">Catálogo</div>
      <div className="filter-tabs" style={{marginBottom:20}}>
        <div className={`filter-tab ${tab==='categories'?'active':''}`} onClick={() => setTab('categories')}>Categorías ({cats.length})</div>
        <div className={`filter-tab ${tab==='services'?'active':''}`} onClick={() => setTab('services')}>Servicios ({svcs.length})</div>
      </div>
      {tab === 'categories' && (
        <>
          <div style={{marginBottom:16}}><button className="btn btn-primary btn-sm" onClick={() => setShowCat(true)}><span className="mi">add</span>Nueva categoría</button></div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead><tr><th>Nombre</th><th>Icono</th><th>Servicios</th><th></th></tr></thead>
              <tbody>{cats.map(c => (<tr key={c.id}><td style={{fontWeight:600}}>{c.name}</td><td><span className="mi">{c.icon}</span></td><td>{c.service_count||0}</td><td><button className="btn btn-ghost btn-sm" style={{color:'var(--red)'}} onClick={() => delCat(c.id)}><span className="mi">delete</span></button></td></tr>))}</tbody>
            </table>
          </div>
        </>
      )}
      {tab === 'services' && (
        <>
          <div style={{marginBottom:16}}><button className="btn btn-primary btn-sm" onClick={() => setShowSvc(true)}><span className="mi">add</span>Nuevo servicio</button></div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead><tr><th>Nombre</th><th>Categoría</th><th>Precio base</th><th></th></tr></thead>
              <tbody>{svcs.map(s => (<tr key={s.id}><td style={{fontWeight:600}}>{s.name}</td><td>{s.category_name}</td><td>{s.base_price_min?`$${s.base_price_min}–$${s.base_price_max}`:'—'}</td><td><button className="btn btn-ghost btn-sm" style={{color:'var(--red)'}} onClick={() => delSvc(s.id)}><span className="mi">delete</span></button></td></tr>))}</tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={showCat} onClose={() => setShowCat(false)} title="Nueva categoría"
        footer={<><button className="btn btn-ghost" onClick={() => setShowCat(false)}>Cancelar</button><button className="btn btn-primary" onClick={saveCat}>Crear</button></>}>
        <div className="form-group"><label className="form-label">Nombre *</label><input className="form-input" value={catForm.name} onChange={e => setCF('name',e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Descripción</label><input className="form-input" value={catForm.description} onChange={e => setCF('description',e.target.value)} /></div>
        <div className="grid-2">
          <div className="form-group"><label className="form-label">Icono (Material Icon)</label><input className="form-input" value={catForm.icon} onChange={e => setCF('icon',e.target.value)} /></div>
          <div className="form-group"><label className="form-label">Color</label><input className="form-input" type="color" value={catForm.color} onChange={e => setCF('color',e.target.value)} /></div>
        </div>
      </Modal>

      <Modal open={showSvc} onClose={() => setShowSvc(false)} title="Nuevo servicio"
        footer={<><button className="btn btn-ghost" onClick={() => setShowSvc(false)}>Cancelar</button><button className="btn btn-primary" onClick={saveSvc}>Crear</button></>}>
        <div className="form-group"><label className="form-label">Categoría *</label>
          <select className="form-input form-select" value={svcForm.category_id} onChange={e => setSF('category_id',e.target.value)}>
            <option value="">-- Elige --</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="form-group"><label className="form-label">Nombre *</label><input className="form-input" value={svcForm.name} onChange={e => setSF('name',e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Descripción</label><textarea className="form-input form-textarea" rows={2} value={svcForm.description} onChange={e => setSF('description',e.target.value)} /></div>
        <div className="grid-2">
          <div className="form-group"><label className="form-label">Precio mínimo ($)</label><input className="form-input" type="number" value={svcForm.base_price_min} onChange={e => setSF('base_price_min',e.target.value)} /></div>
          <div className="form-group"><label className="form-label">Precio máximo ($)</label><input className="form-input" type="number" value={svcForm.base_price_max} onChange={e => setSF('base_price_max',e.target.value)} /></div>
        </div>
      </Modal>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ADMIN: DISPUTES
   ═══════════════════════════════════════════════════════════ */
function AdminDisputes() {
  const [disputes, setDisputes] = useState([]);
  const [sel, setSel] = useState(null);
  const [resolution, setResolution] = useState('');
  const toast = useToast();
  const load = () => apiFetch('/admin/disputes').then(d => setDisputes(d.disputes||[])).catch(()=>{});
  useEffect(() => { load(); }, []);

  const resolve = async () => {
    try {
      await apiFetch(`/admin/disputes/${sel.id}`, { method:'PATCH', body:{ status:'resolved', resolution } });
      toast.success('Disputa resuelta');
      setSel(null);
      load();
    } catch (err) { toast.error(friendlyError(err)); }
  };

  return (
    <div>
      <div className="page-title">Disputas</div>
      {disputes.length === 0 ? <EmptyState icon="gavel" title="Sin disputas" desc="No hay disputas activas" />
        : disputes.map(d => (
          <div key={d.id} className="dispute-card">
            <div className="dispute-head">
              <div><div className="dispute-reason">{d.reason}</div><div className="dispute-meta"><span>Orden #{d.order_id}</span><span>Cliente: {d.client_name||'—'}</span><span>{timeAgo(d.created_at)}</span></div></div>
              <span className={`badge ${d.status==='resolved'?'badge-green':'badge-red'}`}>{d.status==='resolved'?'Resuelta':'Pendiente'}</span>
            </div>
            {d.status !== 'resolved' && (
              <button className="btn btn-primary btn-sm" onClick={() => { setSel(d); setResolution(''); }}><span className="mi">gavel</span>Resolver</button>
            )}
          </div>
        ))}
      <Modal open={!!sel} onClose={() => setSel(null)} title="Resolver disputa"
        footer={<><button className="btn btn-ghost" onClick={() => setSel(null)}>Cancelar</button><button className="btn btn-primary" onClick={resolve}>Resolver</button></>}>
        {sel && <div style={{marginBottom:12,fontSize:'.9rem'}}><strong>Motivo:</strong> {sel.reason}</div>}
        <div className="form-group"><label className="form-label">Resolución *</label><textarea className="form-input form-textarea" rows={4} placeholder="Describe cómo se resuelve..." value={resolution} onChange={e => setResolution(e.target.value)} /></div>
      </Modal>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ADMIN: SETTINGS + BROADCAST
   ═══════════════════════════════════════════════════════════ */
function AdminSettings() {
  const [settings, setSettings] = useState([]);
  const [landingTheme, setLandingTheme] = useState('modern');
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  useEffect(() => {
    apiFetch('/admin/settings').then(d => {
      const obj = d.data || d.settings || {};
      setLandingTheme(obj.landing_theme || 'modern');
      if (Array.isArray(obj)) { setSettings(obj); return; }
      // Convert {key:val} object to array, excluding keys with dedicated UI
      const excluded = new Set(['landing_theme','wompi_enabled','wompi_environment','wompi_public_key','wompi_private_key','wompi_webhook_secret','wompi_webhook_events_key']);
      setSettings(Object.entries(obj).filter(([k]) => !excluded.has(k)).map(([k, v]) => ({ setting_key: k, setting_value: v, setting_type: typeof v === 'boolean' ? 'boolean' : 'text' })));
    }).catch(()=>{});
  }, []);

  const update = (key, value) => setSettings(ss => ss.map(s => s.setting_key === key ? { ...s, setting_value: value } : s));
  const save = async () => {
    setSaving(true);
    try {
      const body = { ...Object.fromEntries(settings.map(s => [s.setting_key, s.setting_value])), landing_theme: landingTheme };
      await apiFetch('/admin/settings', { method:'PUT', body });
      window.dispatchEvent(new CustomEvent('cw:landing-theme', { detail: landingTheme }));
      toast.success('Configuración guardada');
    } catch (err) { toast.error(friendlyError(err)); } finally { setSaving(false); }
  };

  return (
    <div>
      <div className="page-title">Configuración del sistema</div>

      {/* ─── Landing theme picker ─── */}
      <div className="settings-section" style={{marginBottom:24}}>
        <div className="settings-section-title"><span className="mi">palette</span>Tema de la página de inicio</div>
        <p style={{fontSize:'.85rem',color:'var(--gray)',margin:'0 0 18px'}}>Elige el diseño que verán los visitantes al entrar al sitio.</p>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16,maxWidth:600,marginBottom:20}}>
          {[
            { id:'modern', label:'Diseño Moderno', desc:'Landing actual con secciones de servicios, testimonios e imágenes de portafolio temático.', icon:'web_asset', color:'#6366F1' },
            { id:'classic', label:'Diseño Clásico', desc:'Landing con slider animado, estadísticas en tiempo real, FAQ y sección de técnicos destacados.', icon:'dashboard', color:'#2A56FD' },
          ].map(opt => (
            <div key={opt.id} onClick={() => setLandingTheme(opt.id)} style={{
              border:`2.5px solid ${landingTheme===opt.id ? opt.color : '#E2E8F0'}`,
              borderRadius:14, padding:'18px 20px', cursor:'pointer',
              background: landingTheme===opt.id ? `${opt.color}10` : '#fff',
              transition:'all .2s', position:'relative',
            }}>
              {landingTheme===opt.id && <span className="mi" style={{position:'absolute',top:12,right:12,color:opt.color,fontSize:20}}>check_circle</span>}
              <span className="mi" style={{fontSize:28,color:opt.color,display:'block',marginBottom:10}}>{opt.icon}</span>
              <div style={{fontWeight:700,color:'#1e293b',marginBottom:5}}>{opt.label}</div>
              <div style={{fontSize:'.78rem',color:'#6B7280',lineHeight:1.5}}>{opt.desc}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ─── Generic settings ─── */}
      <div className="settings-section">
        <div className="settings-section-title"><span className="mi">settings</span>Parámetros generales</div>
        <div style={{display:'flex',flexDirection:'column',gap:14}}>
          {settings.length === 0 && <div style={{color:'var(--gray)',fontSize:'.85rem'}}>No hay configuraciones adicionales registradas.</div>}
          {settings.map(s => (
            <div key={s.setting_key} className="form-group">
              <label className="form-label">{s.setting_key}</label>
              {s.setting_type === 'boolean'
                ? <select className="form-input form-select" style={{maxWidth:120}} value={s.setting_value} onChange={e => update(s.setting_key, e.target.value)}>
                    <option value="true">Activo</option><option value="false">Inactivo</option>
                  </select>
                : <input className="form-input" style={{maxWidth:300}} value={s.setting_value||''} onChange={e => update(s.setting_key, e.target.value)} />}
              {s.description && <div style={{fontSize:'.78rem',color:'var(--gray)',marginTop:2}}>{s.description}</div>}
            </div>
          ))}
        </div>
        <button className="btn btn-primary" style={{marginTop:20}} disabled={saving} onClick={save}>{saving ? <Spinner /> : 'Guardar configuración'}</button>
      </div>
    </div>
  );
}

function AdminPaymentGateway() {
  const toast = useToast();
  const [cfg, setCfg] = useState({
    wompi_enabled: 'false',
    wompi_environment: 'sandbox',
    wompi_public_key: '',
    wompi_private_key: '',
    wompi_webhook_secret: '',
    wompi_webhook_events_key: '',
  });
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch('/admin/settings').then(d => {
      const s = d.data || {};
      setCfg(c => ({
        ...c,
        wompi_enabled:            s.wompi_enabled            || 'false',
        wompi_environment:        s.wompi_environment        || 'sandbox',
        wompi_public_key:         s.wompi_public_key         || '',
        wompi_private_key:        s.wompi_private_key        || '',
        wompi_webhook_secret:     s.wompi_webhook_secret     || '',
        wompi_webhook_events_key: s.wompi_webhook_events_key || '',
      }));
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      await apiFetch('/admin/settings', { method: 'PUT', body: cfg });
      toast.success('Configuración de WOMPI guardada');
    } catch (err) { toast.error(friendlyError(err)); } finally { setSaving(false); }
  };

  const isProd = cfg.wompi_environment === 'production';
  const baseUrl = isProd ? 'https://api.wompi.sv' : 'https://sandbox.wompi.sv';
  const webhookUrl = `${window.location.origin}/api/payments/wompi/webhook`;

  if (loading) return <div className="loading-page"><Spinner /></div>;

  return (
    <div>
      <div className="page-title">Pasarela de pagos — WOMPI El Salvador</div>
      <div className="page-sub">Configura tu cuenta de WOMPI para procesar pagos reales</div>

      {/* Status banner */}
      <div style={{display:'flex',alignItems:'center',gap:12,padding:'14px 18px',borderRadius:12,marginBottom:24,
        background: cfg.wompi_enabled==='true' ? '#F0FDF4' : '#FFF7ED',
        border: `1.5px solid ${cfg.wompi_enabled==='true' ? '#BBF7D0' : '#FED7AA'}`}}>
        <span className="mi" style={{fontSize:22,color:cfg.wompi_enabled==='true'?'#10B981':'#F59E0B'}}>
          {cfg.wompi_enabled==='true' ? 'check_circle' : 'warning'}
        </span>
        <div style={{flex:1}}>
          <div style={{fontWeight:700,color:cfg.wompi_enabled==='true'?'#065F46':'#92400E'}}>
            {cfg.wompi_enabled==='true' ? 'WOMPI activo — procesando pagos reales' : 'WOMPI desactivado — pagos en modo simulación'}
          </div>
          <div style={{fontSize:'.8rem',color:cfg.wompi_enabled==='true'?'#047857':'#B45309'}}>
            {cfg.wompi_enabled==='true' ? `Entorno: ${isProd ? 'Producción' : 'Sandbox (pruebas)'}` : 'Activa WOMPI para cobrar membresías reales'}
          </div>
        </div>
        <label style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer',userSelect:'none'}}>
          <div style={{position:'relative',width:44,height:24}} onClick={() => set('wompi_enabled', cfg.wompi_enabled==='true'?'false':'true')}>
            <div style={{width:44,height:24,borderRadius:12,background:cfg.wompi_enabled==='true'?'#10B981':'#D1D5DB',transition:'background .2s'}} />
            <div style={{position:'absolute',top:2,left:cfg.wompi_enabled==='true'?22:2,width:20,height:20,borderRadius:'50%',background:'#fff',boxShadow:'0 1px 4px rgba(0,0,0,.2)',transition:'left .2s'}} />
          </div>
          <span style={{fontWeight:600,fontSize:'.88rem'}}>{cfg.wompi_enabled==='true' ? 'Activado' : 'Desactivado'}</span>
        </label>
      </div>

      <div style={{display:'grid',gap:20,gridTemplateColumns:'1fr 1fr'}}>

        {/* Entorno */}
        <div className="card" style={{gridColumn:'1/-1'}}>
          <div className="card-header" style={{display:'flex',alignItems:'center',gap:8}}>
            <span className="mi" style={{color:'#6366F1'}}>tune</span>
            <span className="fw-600">Entorno</span>
          </div>
          <div className="card-body">
            <div className="form-group">
              <label className="form-label">Modo de operación</label>
              <div style={{display:'flex',gap:12,marginTop:6}}>
                {[{val:'sandbox',label:'Sandbox (Pruebas)',sub:'Usa tarjetas de prueba de WOMPI',icon:'science',color:'#6366F1'},
                  {val:'production',label:'Producción',sub:'Procesa cobros reales a clientes',icon:'verified',color:'#10B981'}
                ].map(opt => (
                  <div key={opt.val} onClick={() => set('wompi_environment', opt.val)}
                    style={{flex:1,border:`2px solid ${cfg.wompi_environment===opt.val?opt.color:'#E2E8F0'}`,borderRadius:12,padding:'14px 16px',cursor:'pointer',
                      background:cfg.wompi_environment===opt.val?`${opt.color}10`:'#fff',transition:'all .2s'}}>
                    <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4}}>
                      <span className="mi" style={{color:opt.color,fontSize:20}}>{opt.icon}</span>
                      <span style={{fontWeight:700,color:'#1e293b'}}>{opt.label}</span>
                      {cfg.wompi_environment===opt.val && <span className="mi" style={{fontSize:16,color:opt.color,marginLeft:'auto'}}>radio_button_checked</span>}
                    </div>
                    <div style={{fontSize:'.78rem',color:'#6B7280'}}>{opt.sub}</div>
                  </div>
                ))}
              </div>
              <div style={{marginTop:10,fontSize:'.8rem',color:'#6B7280',display:'flex',alignItems:'center',gap:6}}>
                <span className="mi" style={{fontSize:14}}>link</span>
                Endpoint activo: <code style={{background:'#F1F5F9',borderRadius:4,padding:'1px 6px',fontSize:'.78rem'}}>{baseUrl}</code>
              </div>
            </div>
          </div>
        </div>

        {/* Claves API */}
        <div className="card">
          <div className="card-header" style={{display:'flex',alignItems:'center',gap:8}}>
            <span className="mi" style={{color:'#6366F1'}}>vpn_key</span>
            <span className="fw-600">Claves de API</span>
          </div>
          <div className="card-body" style={{display:'flex',flexDirection:'column',gap:16}}>
            <div className="form-group">
              <label className="form-label">Llave pública (Public Key)</label>
              <input className="form-input" type="text" placeholder="pub_test_xxxx o pub_prod_xxxx"
                value={cfg.wompi_public_key} onChange={e => set('wompi_public_key', e.target.value)} autoComplete="off" />
              <div style={{fontSize:'.75rem',color:'#6B7280',marginTop:3}}>Se usa en el frontend para inicializar el widget de pago</div>
            </div>
            <div className="form-group">
              <label className="form-label">Llave privada (Private Key)</label>
              <input className="form-input" type="password" placeholder="priv_test_xxxx o priv_prod_xxxx"
                value={cfg.wompi_private_key} onChange={e => set('wompi_private_key', e.target.value)} autoComplete="new-password" />
              <div style={{fontSize:'.75rem',color:'#6B7280',marginTop:3}}>Solo se usa en el backend. Nunca se expone al cliente.</div>
            </div>
          </div>
        </div>

        {/* Webhook */}
        <div className="card">
          <div className="card-header" style={{display:'flex',alignItems:'center',gap:8}}>
            <span className="mi" style={{color:'#6366F1'}}>webhook</span>
            <span className="fw-600">Webhook</span>
          </div>
          <div className="card-body" style={{display:'flex',flexDirection:'column',gap:16}}>
            <div className="form-group">
              <label className="form-label">URL del Webhook <span style={{fontSize:'.75rem',color:'#6B7280'}}>(registrar en WOMPI)</span></label>
              <div style={{display:'flex',gap:8,alignItems:'center'}}>
                <input className="form-input" type="text" readOnly value={webhookUrl}
                  style={{flex:1,background:'#F8FAFC',color:'#374151',fontSize:'.82rem',cursor:'text'}} />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(webhookUrl); toast.success('URL copiada'); }}>
                  <span className="mi">content_copy</span>
                </button>
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Secreto de integridad (Integrity Secret)</label>
              <input className="form-input" type="password" placeholder="Secreto del webhook de WOMPI"
                value={cfg.wompi_webhook_secret} onChange={e => set('wompi_webhook_secret', e.target.value)} autoComplete="new-password" />
            </div>
            <div className="form-group">
              <label className="form-label">Llave de eventos (Events Key)</label>
              <input className="form-input" type="password" placeholder="Llave de eventos de WOMPI"
                value={cfg.wompi_webhook_events_key} onChange={e => set('wompi_webhook_events_key', e.target.value)} autoComplete="new-password" />
            </div>
          </div>
        </div>

        {/* Instrucciones */}
        <div className="card" style={{gridColumn:'1/-1'}}>
          <div className="card-header" style={{display:'flex',alignItems:'center',gap:8}}>
            <span className="mi" style={{color:'#F59E0B'}}>info</span>
            <span className="fw-600">¿Cómo configurar WOMPI El Salvador?</span>
          </div>
          <div className="card-body">
            <ol style={{paddingLeft:20,color:'#374151',lineHeight:2,fontSize:'.88rem'}}>
              <li>Crea tu cuenta en <strong>wompi.sv</strong> y accede al <strong>Dashboard → API Keys</strong>.</li>
              <li>Copia tu llave pública (<code style={{background:'#F1F5F9',borderRadius:4,padding:'1px 5px'}}>pub_test_…</code> o <code style={{background:'#F1F5F9',borderRadius:4,padding:'1px 5px'}}>pub_prod_…</code>) y tu llave privada.</li>
              <li>En el Dashboard de WOMPI ve a <strong>Webhooks</strong> y registra la URL de arriba.</li>
              <li>Copia el <strong>Secreto de integridad</strong> y la <strong>Llave de eventos</strong> que WOMPI te genera.</li>
              <li>Pega las claves aquí, elige el entorno correcto y guarda.</li>
              <li>Para probar: usa el entorno <strong>Sandbox</strong> con número de tarjeta de prueba <code style={{background:'#F1F5F9',borderRadius:4,padding:'1px 5px'}}>4242 4242 4242 4242</code>.</li>
            </ol>
          </div>
        </div>
      </div>

      <div style={{display:'flex',gap:12,marginTop:8}}>
        <button className="btn btn-primary" disabled={saving} onClick={save} style={{minWidth:180}}>
          {saving ? <Spinner /> : <><span className="mi">save</span> Guardar configuración</>}
        </button>
      </div>
    </div>
  );
}

function AdminBroadcast() {
  const [form, setForm] = useState({ title:'', message:'', type:'info', target_role:'all' });
  const [sending, setSending] = useState(false);
  const toast = useToast();
  const setF = (k,v) => setForm(f=>({...f,[k]:v}));

  const send = async () => {
    if (!form.title || !form.message) { toast.error('Título y mensaje son obligatorios'); return; }
    setSending(true);
    try {
      const d = await apiFetch('/admin/notifications/broadcast', { method:'POST', body: form });
      toast.success(`Notificación enviada a ${d.sent_count || 'todos'} usuarios`);
      setForm({ title:'', message:'', type:'info', target_role:'all' });
    } catch (err) { toast.error(friendlyError(err)); } finally { setSending(false); }
  };

  return (
    <div>
      <div className="page-title">Notificaciones masivas</div>
      <div className="page-sub">Envía una notificación a todos los usuarios o segmentada por rol</div>
      <div className="card" style={{maxWidth:600}}>
        <div className="card-body" style={{display:'flex',flexDirection:'column',gap:16}}>
          <div className="form-group"><label className="form-label">Título *</label><input className="form-input" value={form.title} onChange={e => setF('title',e.target.value)} /></div>
          <div className="form-group"><label className="form-label">Mensaje *</label><textarea className="form-input form-textarea" rows={4} value={form.message} onChange={e => setF('message',e.target.value)} /></div>
          <div className="grid-2">
            <div className="form-group"><label className="form-label">Tipo</label>
              <select className="form-input form-select" value={form.type} onChange={e => setF('type',e.target.value)}>
                <option value="info">Información</option><option value="success">Éxito</option><option value="warning">Advertencia</option><option value="error">Error</option>
              </select>
            </div>
            <div className="form-group"><label className="form-label">Destinatarios</label>
              <select className="form-input form-select" value={form.target_role} onChange={e => setF('target_role',e.target.value)}>
                <option value="all">Todos</option><option value="client">Solo clientes</option><option value="technician">Solo técnicos</option>
              </select>
            </div>
          </div>
          <button className="btn btn-primary" disabled={sending} onClick={send}>
            {sending ? <Spinner /> : <><span className="mi">campaign</span>Enviar notificación</>}
          </button>
        </div>
      </div>
    </div>
  );
}

function AdminPayments() {
  const [payments, setPayments] = useState([]);
  useEffect(() => { apiFetch('/admin/payments').then(d => setPayments(d.payments||[])).catch(()=>{}); }, []);
  const PAYMENT_STATUS = { pending:'Pendiente', completed:'Completado', failed:'Fallido', refunded:'Reembolsado' };

  return (
    <div>
      <div className="page-title">Pagos</div>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead><tr><th>#</th><th>Tipo</th><th>Monto</th><th>Estado</th><th>Fecha</th></tr></thead>
          <tbody>
            {payments.length === 0
              ? <tr><td colSpan={5} style={{textAlign:'center',padding:32,color:'var(--gray)'}}>Sin pagos registrados</td></tr>
              : payments.map(p => (
                <tr key={p.id}>
                  <td style={{color:'var(--gray)',fontSize:'.8rem'}}>#{p.id}</td>
                  <td>{p.payment_type}</td>
                  <td style={{fontWeight:700}}>{fmtMoney(p.amount)}</td>
                  <td><span className={`badge ${p.status==='completed'?'badge-green':p.status==='failed'?'badge-red':'badge-yellow'}`}>{PAYMENT_STATUS[p.status]||p.status}</span></td>
                  <td>{fmtDate(p.created_at)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}


function ImpersonationBanner({ user, onStop }) {
  return (
    <div style={{
      background: 'linear-gradient(90deg, #7C3AED, #6D28D9)',
      color: '#fff',
      padding: '8px 20px',
      display: 'flex',
      alignItems: 'center',
      gap: 12,
      fontSize: '.85rem',
      fontWeight: 600,
      flexShrink: 0,
      zIndex: 100,
    }}>
      <span className="mi" style={{ fontSize: 18, color: '#DDD6FE' }}>swap_horiz</span>
      <span style={{ flex: 1 }}>
        Estás navegando como{' '}
        <strong style={{ color: '#F5F3FF' }}>
          {user?.full_name || user?.email || `Usuario #${user?.id}`}
        </strong>
        {' '}·{' '}
        <span style={{ color: '#C4B5FD', textTransform: 'capitalize' }}>{user?.role}</span>
      </span>
      <button
        onClick={onStop}
        style={{
          background: 'rgba(255,255,255,.15)',
          border: '1.5px solid rgba(255,255,255,.4)',
          color: '#fff',
          borderRadius: 8,
          padding: '4px 14px',
          fontWeight: 700,
          fontSize: '.82rem',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          whiteSpace: 'nowrap',
        }}
      >
        <span className="mi" style={{ fontSize: 16 }}>arrow_back</span>
        Volver al panel admin
      </button>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   APP SHELL (authenticated with sidebar routing)
   ═══════════════════════════════════════════════════════════ */
const _TAB_TO_PATH_CLIENT = {
  'dashboard': '/dashboard', 'new-order': '/new-order', 'my-orders': '/my-orders',
  'explore-techs': '/explore', 'membership': '/membership', 'addresses': '/addresses',
  'profile': '/profile', 'available-orders': '/available-orders', 'my-proposals': '/my-proposals',
  'my-services': '/my-services', 'kyc': '/kyc', 'medals': '/medals', 'messages': '/messages',
};
const _TAB_TO_PATH_ADMIN = {
  'dashboard': '/admin', 'users': '/admin/users', 'orders': '/admin/orders',
  'kyc-queue': '/admin/kyc', 'catalog': '/admin/catalog', 'disputes': '/admin/disputes',
  'payments': '/admin/payments', 'payment-gateway': '/admin/gateway',
  'settings': '/admin/settings', 'broadcast': '/admin/broadcast', 'profile': '/admin/profile',
};
function getTabFromPath(pathname, role) {
  if (role === 'admin') {
    if (pathname === '/admin' || pathname === '/admin/') return 'dashboard';
    const seg = pathname.replace('/admin/', '');
    const map = { 'users':'users','orders':'orders','kyc':'kyc-queue','catalog':'catalog',
                  'disputes':'disputes','payments':'payments','gateway':'payment-gateway',
                  'settings':'settings','broadcast':'broadcast','profile':'profile' };
    return map[seg] || 'dashboard';
  }
  const PATH_TAB = Object.fromEntries(Object.entries(_TAB_TO_PATH_CLIENT).map(([k,v]) => [v, k]));
  return PATH_TAB[pathname] || 'dashboard';
}
function getPathFromTab(tab, role) {
  if (role === 'admin') return _TAB_TO_PATH_ADMIN[tab] || '/admin';
  return _TAB_TO_PATH_CLIENT[tab] || '/dashboard';
}

const TAB_TITLES = {
  dashboard:'Dashboard', 'new-order':'Nueva orden', 'my-orders':'Mis órdenes',
  'explore-techs':'Explorar técnicos', membership:'Membresía', addresses:'Direcciones',
  profile:'Mi perfil', 'available-orders':'Órdenes disponibles', 'my-proposals':'Mis propuestas',
  'my-services':'Mis servicios', kyc:'Verificación KYC', medals:'Medallas',
  users:'Usuarios', orders:'Órdenes', 'kyc-queue':'Cola KYC', catalog:'Catálogo',
  disputes:'Disputas', payments:'Pagos', 'payment-gateway':'Pasarela de pagos', settings:'Configuración', broadcast:'Notificaciones',
  messages:'Mensajes',
};

function AppShell() {
  const { user, logout, isImpersonating, stopImpersonating } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const tab = getTabFromPath(location.pathname, user?.role);
  const setTab = useCallback((t) => navigate(getPathFromTab(t, user?.role)), [navigate, user?.role]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [chatWith, setChatWith] = useState(null); // { userId, name, avatar }
  const [unreadChat, setUnreadChat] = useState(0);
  const globalWsRef = useRef(null);
  const chatMsgCb = useRef(null); // registered by ChatWindow

  // Global WebSocket: keeps user in wsClients at all times (not just when ChatWindow is open)
  useEffect(() => {
    if (!user?.id) return;
    const token = localStorage.getItem('cw_token');
    if (!token) return;
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${proto}://${window.location.hostname}/ws?token=${encodeURIComponent(token)}`);
    sock.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type === 'chat') chatMsgCb.current?.(data);
      } catch {}
    };
    globalWsRef.current = sock;
    return () => { sock.close(); globalWsRef.current = null; };
  }, [user?.id]);

  useEffect(() => {
    const check = () => apiFetch('/notifications').then(d => setUnread((d.notifications||[]).filter(n=>!n.is_read).length)).catch(()=>{});
    check();
    const iv = setInterval(check, 30000);
    return () => clearInterval(iv);
  }, []);

  // Poll unread chat count for technicians
  useEffect(() => {
    if (user?.role !== 'technician') return;
    const checkChat = () => apiFetch('/chat/conversations')
      .then(d => setUnreadChat((d.data||[]).reduce((sum, c) => sum + (c.unread||0), 0)))
      .catch(()=>{});
    checkChat();
    const iv = setInterval(checkChat, 20000);
    return () => clearInterval(iv);
  }, [user?.role]);

  const openChat = (tech) => setChatWith({
    userId: tech.user_id,
    name: tech.full_name,
    avatar: tech.profile_image_url || null,
  });

  // Opens chat from a conversation (used by TechMessages — peer is a client)
  const openChatFromConversation = (conv) => setChatWith({
    userId: conv.peer_id,
    name: conv.client_name || conv.tech_name || `Usuario #${conv.peer_id}`,
    avatar: null,
  });

  const renderView = () => {
    if (user?.role === 'admin') {
      switch(tab) {
        case 'dashboard': return <AdminDashboard />;
        case 'users': return <AdminUsers />;
        case 'orders': return <AdminOrders />;
        case 'kyc-queue': return <AdminKYCQueue />;
        case 'catalog': return <AdminCatalog />;
        case 'disputes': return <AdminDisputes />;
        case 'payments': return <AdminPayments />;
        case 'payment-gateway': return <AdminPaymentGateway />;
        case 'settings': return <AdminSettings />;
        case 'broadcast': return <AdminBroadcast />;
        case 'profile': return <ProfilePage />;
        default: return <AdminDashboard />;
      }
    }
    if (user?.role === 'technician') {
      switch(tab) {
        case 'dashboard': return <TechDashboard setTab={setTab} />;
        case 'available-orders': return <AvailableOrders />;
        case 'my-proposals': return <MyProposals />;
        case 'my-orders': return <TechOrders />;
        case 'my-services': return <MyServices />;
        case 'messages': return <TechMessages openChatWith={openChatFromConversation} />;
        case 'kyc': return <KYCPage />;
        case 'medals': return <MedalsPage />;
        case 'membership': return <MembershipPage />;
        case 'profile': return <ProfilePage />;
        default: return <TechDashboard setTab={setTab} />;
      }
    }
    // client
    switch(tab) {
      case 'dashboard': return <ClientDashboard setTab={setTab} openChat={openChat} />;
      case 'new-order': return <NewOrderPage setTab={setTab} openChat={openChat} />;
      case 'my-orders': return <ClientOrders />;
      case 'explore-techs': return <ExploreTechs openChat={openChat} />;
      case 'membership': return <MembershipPage />;
      case 'addresses': return <ClientAddresses />;
      case 'profile': return <ProfilePage />;
      default: return <ClientDashboard setTab={setTab} openChat={openChat} />;
    }
  };

  return (
    <div className="app-shell">
      <div className={`sidebar-overlay ${sidebarOpen ? 'visible' : ''}`} onClick={() => setSidebarOpen(false)} />
      <div className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <Sidebar role={user?.role} activeTab={tab} setTab={(t) => { setTab(t); setSidebarOpen(false); }} onLogout={logout} onClose={() => setSidebarOpen(false)} />
      </div>
      <div className="app-main">
        {isImpersonating && <ImpersonationBanner user={user} onStop={stopImpersonating} />}
        <AppHeader
          title={TAB_TITLES[tab] || 'ConfiaWork'}
          onToggleSidebar={() => setSidebarOpen(o => !o)}
          notifCount={unread}
          onNotif={() => setNotifOpen(true)}
        />
        <div className="app-content">
          {renderView()}
        </div>
      </div>
      <BottomNav
        role={user?.role}
        activeTab={tab}
        setTab={(t) => setTab(t)}
        notifCount={unread}
        unreadChat={unreadChat}
      />
      <NotificationsPanel open={notifOpen} onClose={() => setNotifOpen(false)} />
      {chatWith && <ChatWindow chatWith={chatWith} onClose={() => setChatWith(null)} globalWsRef={globalWsRef} onSetMsgCb={(cb) => { chatMsgCb.current = cb; }} />}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   LANDING PAGE — CLASSIC (ConfiaWorks v1 style)
   ═══════════════════════════════════════════════════════════ */
const _LP1_CSS = `.landing-page{margin:0;padding:0;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#313450;overflow-x:hidden}.lp-container{max-width:1200px;margin:0 auto;padding:0 24px}.lp-section-title{margin-bottom:48px}.lp-section-title .lp-tag{display:inline-block;font-size:14px;font-weight:600;color:#5c6bc0;text-transform:uppercase;letter-spacing:2px;margin-bottom:12px}.lp-section-title h2{font-size:38px;font-weight:700;color:#1a1d3d;line-height:1.25;margin-bottom:16px}.lp-section-title p{font-size:17px;color:#6b7280;line-height:1.7;max-width:560px}.lp-section-title.text-center{text-align:center}.lp-section-title.text-center p{margin:0 auto}.lp-main-btn{display:inline-flex;align-items:center;gap:8px;padding:14px 32px;font-size:15px;font-weight:600;border-radius:50px;border:none;cursor:pointer;text-decoration:none;transition:all .3s ease}.lp-btn-primary{background:linear-gradient(135deg,#0057FF,#0044CC);color:#fff;box-shadow:0 8px 24px rgba(0,87,255,0.4)}.lp-btn-primary:hover{transform:translateY(-2px);box-shadow:0 12px 32px rgba(0,87,255,0.55);color:#fff}.lp-btn-outline{background:linear-gradient(135deg,#7C3AED,#6D28D9);color:#fff;box-shadow:0 8px 24px rgba(124,58,237,0.4);border:none}.lp-btn-outline:hover{transform:translateY(-2px);color:#fff}.lp-btn-white{background:#fff;color:#5c6bc0;box-shadow:0 8px 24px rgba(0,0,0,0.15)}.lp-btn-white:hover{transform:translateY(-2px);color:#3949ab}.lp-hero{position:relative;display:flex;align-items:center;overflow:hidden;padding:100px 0 60px}.lp-hero-slide{position:absolute;inset:0;background-size:cover;background-position:center;opacity:0;transition:opacity 1.2s ease;z-index:0}.lp-hero-slide.active{opacity:1}.lp-hero::before{content:'';position:absolute;inset:0;background:linear-gradient(135deg,rgba(4,18,60,.72) 0%,rgba(0,40,120,.58) 55%,rgba(0,20,70,.65) 100%);pointer-events:none;z-index:1}.lp-hero-grid{display:grid;grid-template-columns:1fr 1fr;gap:60px;align-items:center}.lp-hero-content{position:relative;z-index:2}.lp-hero-tag{display:inline-flex;align-items:center;gap:8px;background:rgba(255,255,255,.15);backdrop-filter:blur(8px);color:#fff;padding:6px 16px;border-radius:50px;font-size:13px;font-weight:600;margin-bottom:24px;border:1px solid rgba(255,255,255,.25)}.lp-hero-tag span{width:6px;height:6px;background:#60A5FA;border-radius:50%;display:inline-block}.lp-hero-content h1{font-size:52px;font-weight:800;line-height:1.18;color:#fff;margin-bottom:20px}.lp-gradient-text{background:linear-gradient(135deg,#60A5FA,#93C5FD,#38BDF8);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}.lp-hero-content p{font-size:18px;color:rgba(255,255,255,.82);line-height:1.7;margin-bottom:36px;max-width:480px}.lp-hero-actions{display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:48px}.lp-hero-stats{display:flex;gap:36px}.lp-hero-stat{display:flex;flex-direction:column}.lp-hero-stat strong{font-size:26px;font-weight:800;color:#fff;line-height:1}.lp-hero-stat span{font-size:13px;color:rgba(255,255,255,.65);margin-top:4px}.lp-hero-img-wrap{position:relative;z-index:2;display:flex;justify-content:center}.lp-hero-img-wrap img{width:100%;max-width:520px;filter:drop-shadow(0 24px 48px rgba(92,107,192,.2));animation:lp-float 6s ease-in-out infinite}@keyframes lp-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-18px)}}.lp-hero-dots{position:absolute;bottom:28px;left:50%;transform:translateX(-50%);display:flex;gap:10px;z-index:2}.lp-hero-dot{width:10px;height:10px;border-radius:50%;border:2px solid rgba(255,255,255,.6);background:transparent;cursor:pointer;padding:0;transition:all .3s}.lp-hero-dot.active{background:#fff;border-color:#fff;transform:scale(1.3)}.lp-trust-bar{padding:52px 48px;background:#fff;border-bottom:1px solid #f0f0f0}.lp-trust-bar-title{text-align:center;font-size:10.5px;font-weight:600;letter-spacing:.13em;color:#c0bfbf;margin-bottom:40px;display:flex;align-items:center;gap:20px;justify-content:center}.lp-trust-bar-title::before,.lp-trust-bar-title::after{content:'';flex:1;height:1px;background:#efefef;max-width:200px}.lp-trust-items{display:flex;justify-content:center;align-items:flex-start;gap:60px;flex-wrap:wrap}.lp-trust-item{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center}.lp-trust-icon{width:52px;height:52px;border-radius:14px;background:#eef1fb;display:flex;align-items:center;justify-content:center}.lp-trust-item-label{font-size:14px;font-weight:700;color:#0f1c3f;margin:0}.lp-trust-item-desc{font-size:12px;color:#9ca3af;margin:0}.lp-about{padding:100px 0;background:#fff}.lp-about-grid{display:grid;grid-template-columns:1fr 1fr;gap:80px;align-items:center}.lp-about-img{position:relative}.lp-about-img img{width:100%;max-width:500px;filter:drop-shadow(0 16px 40px rgba(92,107,192,.15))}.lp-about-img-badge{position:absolute;bottom:20px;right:-20px;background:#fff;border-radius:16px;padding:16px 20px;box-shadow:0 8px 32px rgba(0,0,0,.1);display:flex;align-items:center;gap:12px;min-width:200px}.lp-about-img-badge .badge-icon{width:44px;height:44px;background:linear-gradient(135deg,#5c6bc0,#7e57c2);border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:20px;color:#fff;flex-shrink:0}.lp-about-img-badge strong{display:block;font-size:22px;font-weight:800;color:#1a1d3d}.lp-about-img-badge span{font-size:12px;color:#9ca3af}.lp-accordion{margin-bottom:32px}.lp-faq-item{border-radius:12px;background:#fff;box-shadow:0 2px 16px rgba(92,107,192,.08);margin-bottom:12px;overflow:hidden}.lp-faq-btn{display:flex;justify-content:space-between;align-items:center;width:100%;padding:18px 24px;border:none;background:none;font-size:16px;font-weight:600;color:#1a1d3d;cursor:pointer;text-align:left}.lp-faq-icon{width:28px;height:28px;border-radius:50%;background:#f0f2ff;display:flex;align-items:center;justify-content:center;font-size:16px;color:#5c6bc0;flex-shrink:0;transition:all .3s}.lp-faq-btn.open .lp-faq-icon{background:#5c6bc0;color:#fff}.lp-faq-content{padding:0 24px 18px;font-size:15px;color:#6b7280;line-height:1.7;display:none}.lp-faq-content.open{display:block}.lp-services{background:#eef2ff;padding:90px 0}.lp-services-header{text-align:center;margin-bottom:48px}.lp-services-eyebrow{display:inline-flex;align-items:center;gap:10px;font-size:11px;font-weight:700;letter-spacing:.14em;color:#2A56FD;margin-bottom:14px}.lp-services-eyebrow::before,.lp-services-eyebrow::after{content:'';width:28px;height:1.5px;background:#2A56FD;display:block}.lp-services-title{font-size:clamp(28px,3.5vw,44px);font-weight:800;color:#0f1c3f;letter-spacing:-.02em;margin-bottom:12px;line-height:1.15}.lp-services-subtitle{font-size:16px;color:#6b7280;max-width:560px;margin:0 auto}.lp-services-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:20px;margin-bottom:40px}.lp-service-card{background:#fff;border:1px solid rgba(42,86,253,.08);border-radius:16px;padding:28px 24px;cursor:pointer;transition:all .18s}.lp-service-card:hover{box-shadow:0 8px 32px rgba(42,86,253,.1);border-color:rgba(42,86,253,.2);transform:translateY(-3px)}.lp-service-card-icon{width:48px;height:48px;border-radius:13px;background:#eef1fb;display:flex;align-items:center;justify-content:center;margin-bottom:16px}.lp-service-card h3{font-size:15px;font-weight:700;color:#0f1c3f;margin-bottom:7px}.lp-service-card p{font-size:13px;color:#9ca3af;line-height:1.6;margin:0}.lp-services-footer{text-align:center}.lp-btn-services{display:inline-flex;align-items:center;gap:8px;padding:12px 28px;font-size:14px;font-weight:600;border-radius:50px;border:2px solid #2A56FD;background:transparent;color:#2A56FD;cursor:pointer;transition:all .2s;text-decoration:none}.lp-btn-services:hover{background:#2A56FD;color:#fff}.lp-impact{background:#f4f6fb;padding:90px 0}.lp-impact-inner{display:grid;grid-template-columns:1fr 1fr;gap:80px;align-items:start}.lp-impact-left{display:flex;flex-direction:column;gap:32px}.lp-impact-stats-row{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.lp-impact-stat{background:#fff;border-radius:14px;padding:18px 14px;text-align:center;border:1px solid rgba(42,86,253,.07)}.lp-impact-stat-num{font-size:22px;font-weight:800;color:#0f1c3f;line-height:1;margin-bottom:4px}.lp-impact-stat-num span{color:#2A56FD}.lp-impact-stat-label{font-size:11px;color:#6b7280;font-weight:500;line-height:1.4}.lp-impact-right{padding-top:20px}.lp-impact-eyebrow{font-size:11px;font-weight:700;letter-spacing:.13em;color:#2A56FD;display:flex;align-items:center;gap:14px;margin-bottom:18px}.lp-impact-eyebrow::before{content:'';width:28px;height:1.5px;background:#2A56FD}.lp-impact-title{font-size:clamp(28px,3.2vw,40px);font-weight:800;color:#0f1c3f;line-height:1.18;letter-spacing:-.02em;margin-bottom:16px}.lp-impact-blue{color:#2A56FD}.lp-impact-desc{font-size:15px;color:#6b7280;line-height:1.7;margin-bottom:28px}.lp-impact-features{display:flex;flex-direction:column;gap:18px;margin-bottom:32px}.lp-impact-feature{display:flex;align-items:flex-start;gap:14px}.lp-impact-feature-icon{width:38px;height:38px;border-radius:10px;background:#eef1fb;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:18px}.lp-impact-feature-text strong{display:block;font-size:14px;font-weight:700;color:#0f1c3f;margin-bottom:3px}.lp-impact-feature-text span{font-size:13px;color:#6b7280;line-height:1.5}.lp-impact-actions{display:flex;gap:12px;flex-wrap:wrap}.lp-btn-impact{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;background:#2A56FD;color:#fff;border:none;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer;text-decoration:none;transition:all .15s}.lp-btn-impact:hover{background:#1d4fd8;transform:translateY(-1px);color:#fff}.lp-btn-impact-ghost{display:inline-flex;align-items:center;padding:14px 28px;background:transparent;color:#6b7280;border:none;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer;text-decoration:none}.lp-btn-impact-ghost:hover{color:#2A56FD}.lp-how{background:#fff;padding:90px 0}.lp-process-header{text-align:center;margin-bottom:60px}.lp-process-eyebrow{display:inline-flex;align-items:center;gap:10px;font-size:11px;font-weight:700;letter-spacing:.14em;color:#2A56FD;margin-bottom:14px}.lp-process-eyebrow::before,.lp-process-eyebrow::after{content:'';width:28px;height:1.5px;background:#2A56FD;display:block}.lp-process-title{font-size:clamp(28px,3.2vw,40px);font-weight:800;color:#0f1c3f;letter-spacing:-.02em;margin-bottom:12px;line-height:1.18}.lp-process-subtitle{font-size:16px;color:#6b7280;max-width:500px;margin:0 auto}.lp-process-steps{display:grid;grid-template-columns:1fr auto 1fr auto 1fr;align-items:start}.lp-process-step{text-align:center;padding:0 16px}.lp-step-bubble-wrap{position:relative;display:flex;justify-content:center;margin-bottom:24px}.lp-step-bubble{width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,#2A56FD,#5b81ff);display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;color:#fff;position:relative;box-shadow:0 8px 24px rgba(42,86,253,.3);animation:lp-bubble-float 3s ease-in-out infinite}@keyframes lp-bubble-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}.lp-step-bubble-ring{position:absolute;inset:-8px;border-radius:50%;border:2px dashed rgba(42,86,253,.3);animation:lp-ring-spin 8s linear infinite;pointer-events:none}@keyframes lp-ring-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}.lp-step-label{font-size:16px;font-weight:700;color:#0f1c3f;margin-bottom:8px}.lp-step-desc{font-size:13.5px;color:#6b7280;line-height:1.6;max-width:220px;margin:0 auto}.lp-process-connector{display:flex;align-items:center;justify-content:center;padding-top:36px}.lp-connector-line{position:relative;width:80px;height:2px;background:linear-gradient(90deg,#2A56FD,#c7d2fe)}.lp-connector-arrow{position:absolute;right:-2px;top:50%;transform:translateY(-50%);width:0;height:0;border-left:8px solid #c7d2fe;border-top:5px solid transparent;border-bottom:5px solid transparent}.lp-technicians{padding:100px 0;background:linear-gradient(135deg,#f8f9ff 0%,#eef0ff 100%)}.lp-tech-grid{display:grid;grid-template-columns:1fr 1fr;gap:80px;align-items:center}.lp-tech-content{display:flex;flex-direction:column;gap:20px}.lp-tech-content h2{font-size:38px;font-weight:800;color:#1a1d3d;line-height:1.2;margin:4px 0 0}.lp-tech-content p{font-size:17px;color:#6b7280;line-height:1.7;margin:0;max-width:460px}.lp-tech-benefits{display:flex;flex-direction:column;gap:16px}.lp-tech-benefit{display:flex;align-items:flex-start;gap:14px;background:#fff;border-radius:14px;padding:16px 18px;box-shadow:0 2px 12px rgba(92,107,192,.07);border:1px solid #eef0ff}.lp-tech-benefit-icon{font-size:1.5rem;flex-shrink:0}.lp-tech-benefit div{display:flex;flex-direction:column;gap:2px}.lp-tech-benefit strong{font-size:15px;font-weight:700;color:#1a1d3d}.lp-tech-benefit span{font-size:13px;color:#6b7280;line-height:1.4}.lp-tech-steps-row{display:flex;align-items:center;gap:8px;background:#fff;border-radius:12px;padding:14px 18px;border:1px dashed #c7d2fe;flex-wrap:wrap}.lp-tech-step{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;color:#1a1d3d}.lp-tech-step span{width:24px;height:24px;border-radius:50%;background:linear-gradient(135deg,#5c6bc0,#7e57c2);color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;flex-shrink:0}.lp-tech-arrow{font-size:18px;color:#c7d2fe;font-weight:700}.lp-tech-cards-wrap{display:flex;flex-direction:column;gap:16px}.lp-tech-fake-card{background:#fff;border-radius:16px;padding:18px 20px;display:flex;align-items:center;gap:14px;box-shadow:0 4px 24px rgba(92,107,192,.08);border:1px solid #eef0ff;transition:transform .3s}.lp-tech-fake-card:hover{transform:translateY(-3px)}.lp-tfc-avatar{width:48px;height:48px;border-radius:50%;background:linear-gradient(135deg,#5c6bc0,#7e57c2);color:#fff;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:800;flex-shrink:0}.lp-tfc-info{flex:1;display:flex;flex-direction:column;gap:3px}.lp-tfc-info strong{font-size:15px;font-weight:700;color:#1a1d3d}.lp-tfc-info span{font-size:12px;color:#9ca3af}.lp-tfc-row{display:flex;align-items:center;gap:8px}.lp-tfc-stars{color:#f59e0b;font-size:13px;letter-spacing:1px}.lp-tfc-meta{font-size:12px;color:#6b7280;font-weight:600}.lp-tfc-badge{background:#dcfce7;color:#16a34a;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;white-space:nowrap}.lp-tech-cta-note{display:flex;align-items:center;gap:12px;background:linear-gradient(135deg,#ede9fe,#ddd6fe);border-radius:14px;padding:16px 20px}.lp-tech-cta-note span{font-size:1.4rem}.lp-tech-cta-note p{margin:0;font-size:14px;color:#4c1d95;line-height:1.4}.lp-cta{padding:80px 0;background:linear-gradient(135deg,#3949ab 0%,#5c6bc0 50%,#7e57c2 100%);position:relative;overflow:hidden;text-align:center}.lp-cta-inner{position:relative;z-index:1}.lp-cta-inner h2{font-size:40px;font-weight:800;color:#fff;margin-bottom:16px}.lp-cta-inner p{font-size:18px;color:rgba(255,255,255,.8);margin-bottom:36px;max-width:500px;margin-left:auto;margin-right:auto}.lp-cta-actions{display:flex;gap:16px;justify-content:center;flex-wrap:wrap}.lp-footer{background:#0f1120;color:#9ca3af;padding:64px 0 0}.lp-footer-grid{display:grid;grid-template-columns:2fr 1fr 1fr 1.5fr;gap:48px;padding-bottom:48px;border-bottom:1px solid rgba(255,255,255,.07)}.lp-footer-brand h3{font-size:22px;font-weight:800;background:linear-gradient(135deg,#818cf8,#a78bfa);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;margin-bottom:12px}.lp-footer-brand p{font-size:14px;line-height:1.7;color:#6b7280;margin-bottom:24px}.lp-social-links{display:flex;gap:12px;list-style:none;padding:0;margin:0}.lp-social-links a{width:36px;height:36px;border-radius:10px;background:rgba(255,255,255,.06);display:flex;align-items:center;justify-content:center;color:#9ca3af;font-size:15px;text-decoration:none;font-weight:700;transition:all .3s}.lp-social-links a:hover{background:#5c6bc0;color:#fff;transform:translateY(-2px)}.lp-footer-col h4{font-size:15px;font-weight:700;color:#e5e7eb;margin-bottom:20px}.lp-footer-links{list-style:none;padding:0;margin:0}.lp-footer-links li{margin-bottom:10px}.lp-footer-links a{color:#6b7280;text-decoration:none;font-size:14px;transition:color .2s}.lp-footer-links a:hover{color:#818cf8}.lp-footer-contact li{display:flex;align-items:flex-start;gap:10px;margin-bottom:12px;font-size:14px;color:#6b7280;list-style:none}.lp-contact-icon{font-size:15px!important;margin-top:2px;flex-shrink:0;color:#818cf8}.lp-footer-bottom{padding:20px 0;text-align:center;font-size:13px;color:#4b5563}.lp-scroll-top{position:fixed;bottom:32px;right:32px;width:44px;height:44px;background:linear-gradient(135deg,#5c6bc0,#7e57c2);color:#fff;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 4px 16px rgba(92,107,192,.4);opacity:0;pointer-events:none;transition:all .3s;z-index:999;border:none}.lp-scroll-top.visible{opacity:1;pointer-events:all}.lp-scroll-top:hover{transform:translateY(-3px)}@media(max-width:1024px){.lp-hero-grid,.lp-about-grid,.lp-impact-inner{grid-template-columns:1fr;gap:48px}.lp-hero{padding:80px 0 60px;text-align:center}.lp-hero-actions{justify-content:center}.lp-hero-stats{justify-content:center}.lp-services-grid{grid-template-columns:repeat(2,1fr)}.lp-footer-grid{grid-template-columns:1fr 1fr;gap:32px}.lp-about-img-badge{right:0}.lp-process-steps{grid-template-columns:1fr;gap:32px}.lp-process-connector{display:none}.lp-impact-stats-row{grid-template-columns:repeat(2,1fr)}.lp-tech-grid{grid-template-columns:1fr;gap:48px}}@media(max-width:768px){.lp-section-title h2{font-size:28px}.lp-hero-content h1{font-size:36px}.lp-footer-grid{grid-template-columns:1fr}.lp-cta-inner h2{font-size:28px}.lp-trust-items{gap:32px}}@media(max-width:480px){.lp-services-grid{grid-template-columns:1fr}.lp-hero-stats{flex-direction:column;gap:16px;align-items:center}.lp-trust-items{gap:20px}.lp-impact-actions{flex-direction:column}}.lp-navbar{position:fixed;top:0;left:0;right:0;z-index:1000;transition:all .35s ease}.lp-navbar-inner{max-width:1200px;margin:0 auto;padding:0 24px;display:flex;align-items:center;justify-content:space-between;height:72px}.lp-navbar.top{background:transparent}.lp-navbar.scrolled{background:rgba(255,255,255,.97);box-shadow:0 2px 20px rgba(0,0,0,.09);backdrop-filter:blur(12px)}.lp-nav-logo{font-size:22px;font-weight:800;background:linear-gradient(135deg,#c7d2fe,#a5b4fc);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;cursor:pointer;text-decoration:none;letter-spacing:-.02em}.lp-navbar.scrolled .lp-nav-logo{background:linear-gradient(135deg,#0057FF,#5c6bc0);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}.lp-nav-links{display:flex;gap:28px;list-style:none;margin:0;padding:0}.lp-nav-links a{font-size:14px;font-weight:600;text-decoration:none;color:rgba(255,255,255,.88);transition:color .2s}.lp-navbar.scrolled .lp-nav-links a{color:#1a1d3d}.lp-nav-links a:hover{color:#a5b4fc}.lp-navbar.scrolled .lp-nav-links a:hover{color:#5c6bc0}.lp-nav-actions{display:flex;gap:10px;align-items:center}.lp-nav-btn-login{padding:8px 20px;font-size:14px;font-weight:600;border:1.5px solid rgba(255,255,255,.65);border-radius:50px;background:transparent;color:#fff;cursor:pointer;transition:all .2s;text-decoration:none;white-space:nowrap}.lp-nav-btn-login:hover{background:rgba(255,255,255,.15);color:#fff}.lp-navbar.scrolled .lp-nav-btn-login{border-color:#5c6bc0;color:#5c6bc0}.lp-navbar.scrolled .lp-nav-btn-login:hover{background:#5c6bc0;color:#fff}.lp-nav-btn-register{padding:8px 20px;font-size:14px;font-weight:600;border:none;border-radius:50px;background:linear-gradient(135deg,#0057FF,#0044CC);color:#fff;cursor:pointer;transition:all .2s;text-decoration:none;box-shadow:0 4px 12px rgba(0,87,255,.35);white-space:nowrap}.lp-nav-btn-register:hover{transform:translateY(-1px);box-shadow:0 6px 18px rgba(0,87,255,.48);color:#fff}.lp-nav-hamburger{display:none;flex-direction:column;gap:5px;background:none;border:none;cursor:pointer;padding:6px}.lp-nav-hamburger span{display:block;width:24px;height:2px;background:rgba(255,255,255,.9);border-radius:2px;transition:all .3s}.lp-navbar.scrolled .lp-nav-hamburger span{background:#1a1d3d}.lp-nav-mobile{display:none;position:fixed;top:72px;left:0;right:0;background:#fff;box-shadow:0 8px 24px rgba(0,0,0,.13);padding:16px 24px 24px;flex-direction:column;gap:0;z-index:999}.lp-nav-mobile.open{display:flex}.lp-nav-mobile a{font-size:15px;font-weight:600;color:#1a1d3d;text-decoration:none;padding:12px 0;border-bottom:1px solid #f0f0f0;display:block}.lp-nav-mobile a:hover{color:#5c6bc0}.lp-hero{padding-top:160px!important}@media(max-width:768px){.lp-nav-links,.lp-nav-actions{display:none}.lp-nav-hamburger{display:flex}.lp-hero{padding-top:130px!important}}`;

function _useCountUp(target, duration, start) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!start) return;
    let st = null;
    const step = ts => {
      if (!st) st = ts;
      const p = Math.min((ts - st) / duration, 1);
      setCount(Math.floor(p * target));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [target, duration, start]);
  return count;
}

function LandingPageClassic({ onView }) {
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [scroll, setScroll] = useState(false);
  const [statsVis, setStatsVis] = useState(false);
  const [pubStats, setPubStats] = useState(null);
  const [openFaq, setOpenFaq] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const statsRef = useRef(null);

  useEffect(() => {
    const el = document.createElement('style');
    el.id = 'lp1css';
    el.textContent = _LP1_CSS;
    document.head.appendChild(el);
    return () => document.getElementById('lp1css')?.remove();
  }, []);

  useEffect(() => {
    fetch('/api/stats/public').then(r=>r.json()).then(d=>{ if(d.success) setPubStats(d.stats); }).catch(()=>{});
  }, []);

  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setSlide(s => (s+1)%3), 5000);
    return () => clearInterval(t);
  }, [paused]);

  useEffect(() => {
    const f = () => setScroll(window.scrollY > 300);
    window.addEventListener('scroll', f);
    return () => window.removeEventListener('scroll', f);
  }, []);

  useEffect(() => {
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) setStatsVis(true); }, { threshold: 0.3 });
    if (statsRef.current) obs.observe(statsRef.current);
    return () => obs.disconnect();
  }, []);

  const goCli = e => { e.preventDefault(); onView('register','client'); };
  const goTech = e => { e.preventDefault(); onView('register','technician'); };

  const c1 = _useCountUp(1500, 1800, statsVis);
  const c2 = _useCountUp(2400, 1800, statsVis);
  const c3 = _useCountUp(500,  1800, statsVis);
  const c4 = _useCountUp(14,   1800, statsVis);

  const faqs = [
    { q:'¿Cómo funciona ConfiaWork?', a:'Publicas tu solicitud de servicio, los técnicos verificados en tu zona envían propuestas, tú eliges el que mejor se adapte a tu necesidad y presupuesto, coordinas la visita y listo.' },
    { q:'¿Los técnicos están verificados?', a:'Sí. Cada técnico pasa por un proceso de verificación de identidad, validación de habilidades y revisión de antecedentes antes de ser aprobado en la plataforma.' },
    { q:'¿Cómo realizo el pago?', a:'Puedes pagar directamente al técnico en efectivo o mediante transferencia. También puedes usar WOMPI para pagos en línea seguros.' },
    { q:'¿Qué garantías tengo como cliente?', a:'Contamos con un sistema de calificaciones y reseñas verificadas, un centro de resolución de disputas y soporte al cliente para cualquier inconveniente.' },
  ];

  const services = [
    { t:'Electricidad', d:'Instalaciones, reparaciones eléctricas y mantenimiento preventivo.' },
    { t:'Plomería', d:'Fugas, instalación de tuberías, calentadores y sistemas de agua.' },
    { t:'Carpintería', d:'Muebles a medida, puertas, ventanas y estructuras de madera.' },
    { t:'Aire Acondicionado', d:'Instalación, mantenimiento y reparación de sistemas de climatización.' },
    { t:'Pintura', d:'Pintura interior, exterior y decorativa con acabados profesionales.' },
    { t:'Albañilería', d:'Pisos, azulejos, remodelaciones menores y obras civiles.' },
    { t:'Limpieza Profunda', d:'Servicio de limpieza completa para hogares, oficinas y post-obra.' },
    { t:'Cerrajería', d:'Apertura de emergencia, cambio de chapa y duplicado de llaves.' },
  ];

  return (
    <div className="landing-page">
      {/* ── NAVBAR ── */}
      <nav className={`lp-navbar${scroll ? ' scrolled' : ' top'}`}>
        <div className="lp-navbar-inner">
          <a href="#" className="lp-nav-logo" onClick={e => e.preventDefault()}>ConfiaWork</a>
          <ul className="lp-nav-links">
            <li><a href="#" onClick={e => e.preventDefault()}>Servicios</a></li>
            <li><a href="#" onClick={e => e.preventDefault()}>Nosotros</a></li>
            <li><a href="#" onClick={e => e.preventDefault()}>¿Cómo funciona?</a></li>
            <li><a href="#" onClick={e => e.preventDefault()}>Técnicos</a></li>
          </ul>
          <div className="lp-nav-actions">
            <a href="#" className="lp-nav-btn-login" onClick={e => { e.preventDefault(); onView('login'); }}>Iniciar sesión</a>
            <a href="#" className="lp-nav-btn-register" onClick={goCli}>Registrarse</a>
          </div>
          <button className="lp-nav-hamburger" onClick={() => setNavOpen(o => !o)} aria-label="Menú">
            <span /><span /><span />
          </button>
        </div>
      </nav>
      <div className={`lp-nav-mobile${navOpen ? ' open' : ''}`}>
        <a href="#" onClick={e => { e.preventDefault(); setNavOpen(false); }}>Servicios</a>
        <a href="#" onClick={e => { e.preventDefault(); setNavOpen(false); }}>Nosotros</a>
        <a href="#" onClick={e => { e.preventDefault(); setNavOpen(false); }}>¿Cómo funciona?</a>
        <a href="#" onClick={e => { e.preventDefault(); setNavOpen(false); }}>Técnicos</a>
        <a href="#" onClick={e => { e.preventDefault(); setNavOpen(false); onView('login'); }} style={{borderTop:'2px solid #eef1fb',paddingTop:14,color:'#5c6bc0',fontWeight:700}}>Iniciar sesión</a>
        <a href="#" onClick={e => { e.preventDefault(); setNavOpen(false); goCli(e); }} style={{color:'#0057FF',fontWeight:700}}>Registrarse</a>
      </div>
      {/* ── HERO ── */}
      <section className="lp-hero" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
        {['/landing/bg_hero_01.jpg','/landing/bg_hero_02.jpg','/landing/bg_hero_03.jpg'].map((src,i) => (
          <div key={i} className={`lp-hero-slide${slide===i?' active':''}`} style={{backgroundImage:`url('${src}')`}} />
        ))}
        <div className="lp-container">
          <div className="lp-hero-grid">
            <div className="lp-hero-content">
              <div className="lp-hero-tag"><span></span>Plataforma #1 en El Salvador</div>
              <h1>Servicios de Confianza<br/>para <span className="lp-gradient-text">tu Hogar</span></h1>
              <p>Conectamos a familias salvadoreñas con técnicos calificados y verificados. Electricidad, plomería, carpintería y más, a un clic de distancia.</p>
              <div className="lp-hero-actions">
                <a href="#" onClick={goCli} className="lp-main-btn lp-btn-primary"><span className="mi" style={{fontSize:18}}>home</span>Solicitar Servicio</a>
                <a href="#" onClick={goTech} className="lp-main-btn lp-btn-outline"><span className="mi" style={{fontSize:18}}>construction</span>Soy Técnico</a>
              </div>
              <div className="lp-hero-stats">
                <div className="lp-hero-stat"><strong>{pubStats ? pubStats.technicians+'+' : '500+'}</strong><span>Técnicos activos</span></div>
                <div className="lp-hero-stat"><strong>{pubStats ? pubStats.total_orders+'+' : '2,000+'}</strong><span>Servicios registrados</span></div>
                <div className="lp-hero-stat"><strong>{pubStats ? Number(pubStats.avg_rating).toFixed(1)+'★' : '4.8★'}</strong><span>Valoración media</span></div>
              </div>
            </div>
            <div className="lp-hero-img-wrap">
              <img src="/landing/hero-img.svg" alt="ConfiaWork" />
            </div>
          </div>
        </div>
        <div className="lp-hero-dots">
          {[0,1,2].map(i => <button key={i} className={`lp-hero-dot${slide===i?' active':''}`} onClick={() => setSlide(i)} />)}
        </div>
      </section>

      {/* ── TRUST BAR ── */}
      <section className="lp-trust-bar">
        <p className="lp-trust-bar-title">RECONOCIDOS POR LA COMUNIDAD SALVADOREÑA</p>
        <div className="lp-trust-items">
          {[['🔒','Pago Seguro','Cifrado SSL'],['✅','Verificado','Identidad confirmada'],['⭐','Top Rated','Mejor calificado'],['❤️','Garantía','Reembolso 30 días'],['📍','El Salvador','Hecho localmente']].map(([ic,lb,ds]) => (
            <div key={lb} className="lp-trust-item">
              <div className="lp-trust-icon" style={{fontSize:22}}>{ic}</div>
              <p className="lp-trust-item-label">{lb}</p>
              <p className="lp-trust-item-desc">{ds}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── ABOUT + FAQ ── */}
      <section className="lp-about">
        <div className="lp-container">
          <div className="lp-about-grid">
            <div className="lp-about-img">
              <img src="/landing/about-img.svg" alt="Sobre ConfiaWork" />
              <div className="lp-about-img-badge">
                <div className="badge-icon"><span className="mi" style={{fontSize:22}}>verified_user</span></div>
                <div><strong>100%</strong><span>Técnicos verificados</span></div>
              </div>
            </div>
            <div>
              <div className="lp-section-title">
                <span className="lp-tag">¿Por qué ConfiaWork?</span>
                <h2>La forma más segura de contratar servicios del hogar</h2>
                <p>Por eso cada técnico pasa por un riguroso proceso de verificación antes de ser aceptado.</p>
              </div>
              <div className="lp-accordion">
                {faqs.map((f,i) => (
                  <div key={i} className="lp-faq-item">
                    <button className={`lp-faq-btn${openFaq===i?' open':''}`} onClick={() => setOpenFaq(openFaq===i?null:i)}>
                      {f.q}<span className="lp-faq-icon">{openFaq===i?'−':'+'}</span>
                    </button>
                    <div className={`lp-faq-content${openFaq===i?' open':''}`}>{f.a}</div>
                  </div>
                ))}
              </div>
              <a href="#" onClick={goCli} className="lp-main-btn lp-btn-primary"><span className="mi" style={{fontSize:18}}>check_circle</span>Comenzar Ahora</a>
            </div>
          </div>
        </div>
      </section>

      {/* ── SERVICES ── */}
      <section className="lp-services">
        <div className="lp-container">
          <div className="lp-services-header">
            <div className="lp-services-eyebrow">CATEGORÍAS</div>
            <h2 className="lp-services-title">Servicios disponibles en tu zona</h2>
            <p className="lp-services-subtitle">Profesionales calificados para cualquier necesidad de mantenimiento y reparación.</p>
          </div>
          <div className="lp-services-grid">
            {services.map(s => (
              <div key={s.t} className="lp-service-card" onClick={goCli}>
                <div className="lp-service-card-icon"><span className="mi" style={{fontSize:22,color:'#2A56FD'}}>build</span></div>
                <h3>{s.t}</h3>
                <p>{s.d}</p>
              </div>
            ))}
          </div>
          <div className="lp-services-footer">
            <a href="#" onClick={goCli} className="lp-btn-services"><span className="mi" style={{fontSize:15}}>search</span>Ver todos los servicios</a>
          </div>
        </div>
      </section>

      {/* ── IMPACT ── */}
      <section className="lp-impact" ref={statsRef}>
        <div className="lp-container">
          <div className="lp-impact-inner">
            <div className="lp-impact-left">
              <div className="lp-impact-stats-row">
                {[[c1,'+','Clientes satisfechos'],[c2,'+','Servicios completados'],[c3,'+','Técnicos verificados'],[c4,'+','Departamentos cubiertos']].map(([n,s,l]) => (
                  <div key={l} className="lp-impact-stat">
                    <div className="lp-impact-stat-num">{n.toLocaleString()}<span>{s}</span></div>
                    <div className="lp-impact-stat-label">{l}</div>
                  </div>
                ))}
              </div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
                {[['⭐','Calificación promedio',pubStats?Number(pubStats.avg_rating).toFixed(1):'4.8','/5.0'],['✅','KYC verificados','100','%'],['⚡','Tiempo respuesta','<2h',''],['🛡️','Garantía','30',' días']].map(([ic,lb,v,u]) => (
                  <div key={lb} style={{background:'#fff',borderRadius:14,padding:'16px 14px',textAlign:'center',border:'1px solid rgba(42,86,253,.07)'}}>
                    <div style={{fontSize:22,marginBottom:4}}>{ic}</div>
                    <div style={{fontSize:20,fontWeight:800,color:'#0f1c3f'}}>{v}<span style={{fontSize:12,color:'#6b7280'}}>{u}</span></div>
                    <div style={{fontSize:11,color:'#6b7280',marginTop:2}}>{lb}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="lp-impact-right">
              <span className="lp-impact-eyebrow">NUESTRO IMPACTO</span>
              <h2 className="lp-impact-title">Creciendo junto a<br/><span className="lp-impact-blue">El Salvador</span></h2>
              <p className="lp-impact-desc">Cada día más familias confían en ConfiaWork para encontrar el técnico adecuado. Únete y accede a profesionales verificados cerca de ti.</p>
              <div className="lp-impact-features">
                {[['⏰','Respuesta en menos de 2h','Técnicos disponibles en tu zona listos para atenderte.'],['🔒','Pago 100% seguro','Transacciones cifradas con SSL. Tu dinero protegido.'],['❤️','Garantía de satisfacción','Reembolso en 30 días si el servicio no cumple tus expectativas.']].map(([ic,t,d]) => (
                  <div key={t} className="lp-impact-feature">
                    <div className="lp-impact-feature-icon">{ic}</div>
                    <div className="lp-impact-feature-text"><strong>{t}</strong><span>{d}</span></div>
                  </div>
                ))}
              </div>
              <div className="lp-impact-actions">
                <a href="#" onClick={goCli} className="lp-btn-impact">Únete ahora →</a>
                <a href="#" onClick={goCli} className="lp-btn-impact-ghost">Ver técnicos →</a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── HOW IT WORKS ── */}
      <section className="lp-how">
        <div className="lp-container">
          <div className="lp-process-header">
            <div className="lp-process-eyebrow">PROCESO</div>
            <h2 className="lp-process-title">¿Cómo funciona ConfiaWork?</h2>
            <p className="lp-process-subtitle">En solo tres pasos puedes tener un técnico profesional en tu hogar.</p>
          </div>
          <div className="lp-process-steps">
            {[
              {n:1,l:'Publica tu Solicitud',d:'Describe el servicio que necesitas, indica tu ubicación y el presupuesto estimado.'},
              null,
              {n:2,l:'Recibe Propuestas',d:'Técnicos verificados de tu zona envían cotizaciones. Compara perfiles y precios.'},
              null,
              {n:3,l:'Confirma y Listo',d:'Elige al mejor técnico, coordina la visita y califica el servicio al finalizar.'},
            ].map((s,i) => s===null ? (
              <div key={i} className="lp-process-connector"><div className="lp-connector-line"><div className="lp-connector-arrow"></div></div></div>
            ) : (
              <div key={i} className="lp-process-step">
                <div className="lp-step-bubble-wrap">
                  <div className="lp-step-bubble">{s.n}<div className="lp-step-bubble-ring"></div></div>
                </div>
                <p className="lp-step-label">{s.l}</p>
                <p className="lp-step-desc">{s.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── TECHNICIANS ── */}
      <section className="lp-technicians">
        <div className="lp-container">
          <div className="lp-tech-grid">
            <div className="lp-tech-content">
              <span className="lp-tag">Para Técnicos</span>
              <h2>Convierte tus habilidades en ingresos estables</h2>
              <p>Únete a la red de técnicos verificados más confiable de El Salvador. Encuentra clientes, crece tu negocio y trabaja con libertad.</p>
              <div className="lp-tech-benefits">
                {[['💵','Más ingresos','Accede a cientos de solicitudes activas en tu zona cada semana'],['📅','Horario flexible','Acepta trabajos cuando quieras. Tú decides tu disponibilidad'],['⭐','Construye tu reputación','Calificaciones reales que te diferencian y traen más clientes'],['🛡️','Clientes verificados','Todos los clientes tienen perfil validado. Menos riesgo, más confianza']].map(([ic,t,d]) => (
                  <div key={t} className="lp-tech-benefit">
                    <span className="lp-tech-benefit-icon">{ic}</span>
                    <div><strong>{t}</strong><span>{d}</span></div>
                  </div>
                ))}
              </div>
              <div className="lp-tech-steps-row">
                {[['1','Regístrate gratis'],['2','Verifica tu perfil'],['3','Recibe trabajos']].map(([n,l],i) => (
                  <React.Fragment key={n}><div className="lp-tech-step"><span>{n}</span>{l}</div>{i<2&&<span className="lp-tech-arrow">→</span>}</React.Fragment>
                ))}
              </div>
              <a href="#" onClick={goTech} className="lp-main-btn lp-btn-primary" style={{marginTop:8,alignSelf:'flex-start'}}>
                <span className="mi" style={{fontSize:18}}>construction</span>Registrarme como Técnico
              </a>
            </div>
            <div className="lp-tech-cards-wrap">
              {[['JM','Juan Martínez','Electricista certificado · San Salvador','4.9',87,'linear-gradient(135deg,#5c6bc0,#7e57c2)'],['CR','Carlos Ramos','Plomero profesional · Santa Ana','4.8',62,'linear-gradient(135deg,#16a34a,#22c55e)'],['AL','Ana López','Limpieza profunda · San Miguel','4.9',104,'linear-gradient(135deg,#f59e0b,#fbbf24)']].map(([in2,nm,rl,rt,jb,bg]) => (
                <div key={in2} className="lp-tech-fake-card">
                  <div className="lp-tfc-avatar" style={{background:bg}}>{in2}</div>
                  <div className="lp-tfc-info">
                    <strong>{nm}</strong><span>{rl}</span>
                    <div className="lp-tfc-row"><span className="lp-tfc-stars">★★★★★</span><span className="lp-tfc-meta">{rt} · {jb} trabajos</span></div>
                  </div>
                  <span className="lp-tfc-badge">✓ Verificado</span>
                </div>
              ))}
              <div className="lp-tech-cta-note"><span>🔥</span><p><strong>+500 técnicos activos</strong> ya están generando ingresos en ConfiaWork</p></div>
            </div>
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="lp-cta">
        <div className="lp-container">
          <div className="lp-cta-inner">
            <h2>¿Eres técnico calificado?</h2>
            <p>Únete a nuestra plataforma y accede a cientos de clientes que buscan tus servicios.</p>
            <div className="lp-cta-actions">
              <a href="#" onClick={goTech} className="lp-main-btn lp-btn-white"><span className="mi" style={{fontSize:18}}>groups</span>Registrarme como Técnico</a>
              <a href="#" onClick={goCli} className="lp-main-btn" style={{background:'rgba(255,255,255,0.15)',color:'#fff',border:'2px solid rgba(255,255,255,0.5)'}}><span className="mi" style={{fontSize:18}}>home</span>Solicitar un Servicio</a>
            </div>
          </div>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="lp-footer">
        <div className="lp-container">
          <div className="lp-footer-grid">
            <div className="lp-footer-brand">
              <h3>ConfiaWork</h3>
              <p>La plataforma de servicios del hogar más confiable de El Salvador. Conectamos familias con técnicos verificados.</p>
              <ul className="lp-social-links"><li><a href="#">f</a></li><li><a href="#">ig</a></li><li><a href="#">wa</a></li></ul>
            </div>
            <div className="lp-footer-col">
              <h4>Plataforma</h4>
              <ul className="lp-footer-links">
                <li><a href="#" onClick={goCli}>Solicitar servicio</a></li>
                <li><a href="#" onClick={goTech}>Ser técnico</a></li>
                <li><a href="#" onClick={e=>{e.preventDefault();onView('login');}}>Iniciar sesión</a></li>
              </ul>
            </div>
            <div className="lp-footer-col">
              <h4>Servicios</h4>
              <ul className="lp-footer-links">
                {['Electricidad','Plomería','Carpintería','Aire Acondicionado','Pintura','Albañilería'].map(s => <li key={s}><a href="#" onClick={goCli}>{s}</a></li>)}
              </ul>
            </div>
            <div className="lp-footer-col">
              <h4>Contacto</h4>
              <ul className="lp-footer-links lp-footer-contact">
                <li><span className="mi lp-contact-icon">location_on</span>San Salvador, El Salvador</li>
                <li><span className="mi lp-contact-icon">phone</span>+503 7000-0000</li>
                <li><span className="mi lp-contact-icon">mail</span>info@confiaworksv.com</li>
              </ul>
            </div>
          </div>
          <div className="lp-footer-bottom">© {new Date().getFullYear()} ConfiaWork — Todos los derechos reservados.</div>
        </div>
      </footer>
      <button className={`lp-scroll-top${scroll?' visible':''}`} onClick={() => window.scrollTo({top:0,behavior:'smooth'})}>
        <span className="mi">keyboard_arrow_up</span>
      </button>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   ARIA — DEEPSEEK AI CHAT WIDGET
   ═══════════════════════════════════════════════════════════ */
const ARIA_WIDGET_CSS = `
.aria-btn{position:fixed;bottom:28px;right:28px;width:56px;height:56px;border-radius:50%;background:linear-gradient(135deg,#1565C0,#0d47a1);color:#fff;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 24px rgba(21,101,192,.45);z-index:9999;transition:transform .2s,box-shadow .2s;font-size:26px}
.aria-btn:hover{transform:scale(1.1) translateY(-2px);box-shadow:0 10px 32px rgba(21,101,192,.55)}
.aria-btn .aria-badge{position:absolute;top:-2px;right:-2px;width:14px;height:14px;background:#10b981;border-radius:50%;border:2px solid #fff}
.aria-panel{position:fixed;bottom:96px;right:28px;width:370px;max-height:520px;background:#fff;border-radius:20px;box-shadow:0 12px 48px rgba(0,0,0,.18);display:flex;flex-direction:column;z-index:9998;overflow:hidden;border:1px solid #e8eaf6;animation:aria-slide-up .25s ease}
@keyframes aria-slide-up{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
.aria-header{background:linear-gradient(135deg,#1565C0,#0d47a1);color:#fff;padding:14px 18px;display:flex;align-items:center;gap:12px}
.aria-header-avatar{width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0}
.aria-header-info{flex:1}
.aria-header-name{font-weight:700;font-size:.95rem;line-height:1.2}
.aria-header-status{font-size:.75rem;opacity:.85;display:flex;align-items:center;gap:5px}
.aria-header-status::before{content:'';width:7px;height:7px;background:#4ade80;border-radius:50%;display:inline-block}
.aria-close{background:none;border:none;color:rgba(255,255,255,.8);cursor:pointer;padding:4px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:18px}
.aria-close:hover{color:#fff;background:rgba(255,255,255,.15)}
.aria-messages{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px;background:#f8faff}
.aria-msg{max-width:82%;padding:10px 14px;border-radius:16px;font-size:.87rem;line-height:1.55;word-break:break-word}
.aria-msg.user{align-self:flex-end;background:#1565C0;color:#fff;border-bottom-right-radius:4px}
.aria-msg.aria{align-self:flex-start;background:#fff;color:#1a237e;border:1px solid #e8eaf6;border-bottom-left-radius:4px;box-shadow:0 1px 4px rgba(0,0,0,.06)}
.aria-typing{align-self:flex-start;background:#fff;border:1px solid #e8eaf6;border-radius:16px;border-bottom-left-radius:4px;padding:10px 16px;display:flex;gap:5px;align-items:center}
.aria-typing span{width:7px;height:7px;background:#94a3b8;border-radius:50%;animation:aria-dot 1.2s infinite}
.aria-typing span:nth-child(2){animation-delay:.2s}
.aria-typing span:nth-child(3){animation-delay:.4s}
@keyframes aria-dot{0%,80%,100%{transform:scale(0.7);opacity:.5}40%{transform:scale(1);opacity:1}}
.aria-footer{padding:12px;border-top:1px solid #e8eaf6;background:#fff;display:flex;gap:8px;align-items:flex-end}
.aria-input{flex:1;border:1.5px solid #e2e8f0;border-radius:12px;padding:9px 12px;font-size:.87rem;resize:none;outline:none;max-height:100px;font-family:inherit;color:#1a237e;transition:border-color .15s}
.aria-input:focus{border-color:#1565C0}
.aria-send{background:#1565C0;color:#fff;border:none;border-radius:10px;width:38px;height:38px;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;font-size:18px;transition:background .15s}
.aria-send:hover{background:#0d47a1}
.aria-send:disabled{background:#94a3b8;cursor:not-allowed}
.aria-suggestions{display:flex;flex-direction:column;gap:6px;padding:0 16px 8px}
.aria-chip{background:#eef2ff;color:#1565C0;border:none;border-radius:20px;padding:6px 14px;font-size:.8rem;cursor:pointer;text-align:left;transition:background .15s;width:100%}
.aria-chip:hover{background:#dde8ff}
@media(max-width:480px){.aria-panel{width:calc(100vw - 32px);right:16px;bottom:88px}.aria-btn{right:16px;bottom:16px}}
`;

const ARIA_QUICK_REPLIES = [
  '¿Cómo publico un servicio?',
  '¿Cómo me registro como técnico?',
  '¿Qué servicios ofrecen?',
  '¿Cómo funciona el pago?',
];

function AIChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([
    { role: 'assistant', content: '¡Hola! 👋 Soy **Aria**, tu asistente virtual de ConfiaWork. ¿En qué puedo ayudarte hoy?' }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [showChips, setShowChips] = useState(true);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const { user } = useAuth();

  useEffect(() => {
    const el = document.createElement('style');
    el.id = 'aria-widget-css';
    el.textContent = ARIA_WIDGET_CSS;
    document.head.appendChild(el);
    return () => document.getElementById('aria-widget-css')?.remove();
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
      setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [open, messages]);

  const sendMessage = async (text) => {
    const content = (text || input).trim();
    if (!content || loading) return;
    setInput('');
    setShowChips(false);
    const newMessages = [...messages, { role: 'user', content }];
    setMessages(newMessages);
    setLoading(true);
    try {
      const token = localStorage.getItem('cw_token');
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ messages: newMessages }),
      });
      const data = await res.json();
      if (data.success) {
        setMessages(m => [...m, { role: 'assistant', content: data.reply }]);
      } else {
        setMessages(m => [...m, { role: 'assistant', content: 'Lo siento, ocurrió un error. Intenta de nuevo.' }]);
      }
    } catch {
      setMessages(m => [...m, { role: 'assistant', content: 'No pude conectarme. Verifica tu conexión.' }]);
    } finally {
      setLoading(false);
    }
  };

  const handleKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  };

  const renderContent = (text) => {
    return text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br/>');
  };

  if (!user && !open) {
    return (
      <>
        <button className="aria-btn" onClick={() => setOpen(true)} title="Asistente IA">
          <span className="mi" style={{ fontSize: 26 }}>smart_toy</span>
          <span className="aria-badge" />
        </button>
      </>
    );
  }

  return (
    <>
      {open && (
        <div className="aria-panel">
          <div className="aria-header">
            <div className="aria-header-avatar">
              <span className="mi">smart_toy</span>
            </div>
            <div className="aria-header-info">
              <div className="aria-header-name">Aria — Asistente ConfiaWork</div>
              <div className="aria-header-status">En línea • Siempre disponible</div>
            </div>
            <button className="aria-close" onClick={() => setOpen(false)}>
              <span className="mi">close</span>
            </button>
          </div>

          <div className="aria-messages">
            {messages.map((m, i) => (
              <div key={i} className={`aria-msg ${m.role === 'user' ? 'user' : 'aria'}`}
                dangerouslySetInnerHTML={{ __html: renderContent(m.content) }} />
            ))}
            {loading && (
              <div className="aria-typing">
                <span /><span /><span />
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {showChips && messages.length === 1 && (
            <div className="aria-suggestions">
              {ARIA_QUICK_REPLIES.map((q, i) => (
                <button key={i} className="aria-chip" onClick={() => sendMessage(q)}>{q}</button>
              ))}
            </div>
          )}

          <div className="aria-footer">
            <textarea
              ref={inputRef}
              className="aria-input"
              placeholder="Escribe tu pregunta..."
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKey}
              rows={1}
            />
            <button className="aria-send" onClick={() => sendMessage()} disabled={loading || !input.trim()}>
              <span className="mi">send</span>
            </button>
          </div>
        </div>
      )}
      <button className="aria-btn" onClick={() => setOpen(o => !o)} title="Asistente IA Aria">
        <span className="mi" style={{ fontSize: 26 }}>{open ? 'close' : 'smart_toy'}</span>
        {!open && <span className="aria-badge" />}
      </button>
    </>
  );
}

/* ═══════════════════════════════════════════════════════════
   ROOT APP — view router
   ═══════════════════════════════════════════════════════════ */
function PrivateRoute({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  return children;
}

function AppRoutes({ landingTheme }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Build onView for backward-compat with LandingPage components
  const onView = useCallback((v, role) => {
    if (v === 'landing') navigate('/');
    else if (v === 'login') navigate('/login');
    else if (v === 'register') navigate(role ? `/register/${role}` : '/register');
    else if (v === 'forgot-password') navigate('/forgot-password');
    else if (v === 'app') navigate(user?.role === 'admin' ? '/admin' : user?.role === 'client' ? '/new-order' : '/dashboard', { replace: true });
  }, [navigate, user?.role]);

  // Auto-redirect logged-in users away from public pages
  useEffect(() => {
    if (user) {
      const isPublic = ['/', '/login', '/forgot-password'].includes(location.pathname)
        || location.pathname.startsWith('/register');
      if (isPublic) {
        navigate(user.role === 'admin' ? '/admin' : user.role === 'client' ? '/new-order' : '/dashboard', { replace: true });
      }
    }
  }, [user, location.pathname]);

  return (
    <Routes>
      <Route path="/" element={landingTheme === 'classic' ? <LandingPageClassic onView={onView} /> : <LandingPage onView={onView} />} />
      <Route path="/login" element={<LoginPage onView={onView} />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/register/:role" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage onView={onView} />} />
      <Route path="/*" element={<PrivateRoute><AppShell /></PrivateRoute>} />
    </Routes>
  );
}

function App() {
  const [landingTheme, setLandingTheme] = useState('modern');

  useEffect(() => {
    fetch('/api/settings/public')
      .then(r => r.json())
      .then(d => { if (d.success) setLandingTheme(d.data?.landing_theme || 'modern'); })
      .catch(() => {});
    const handler = (e) => setLandingTheme(e.detail);
    window.addEventListener('cw:landing-theme', handler);
    return () => window.removeEventListener('cw:landing-theme', handler);
  }, []);

  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AppRoutes landingTheme={landingTheme} />
          <AIChatWidget />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

/* ═══════════════════════════════════════════════════════════
   BOOTSTRAP
   ═══════════════════════════════════════════════════════════ */
const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);

