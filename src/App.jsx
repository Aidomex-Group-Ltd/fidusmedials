import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { Sidebar } from './components/common/Sidebar';
import { Navbar } from './components/common/Navbar';
import { RoleSwitcher } from './components/common/RoleSwitcher';
import { ChatBot } from './components/common/ChatBot';

// Dedicated Role Portals
import { DoctorPortal } from './pages/doctor/DoctorPortal';
import { PatientPortal } from './pages/patient/PatientPortal';
import { AdminPortal } from './pages/admin/AdminPortal';
import { NursePortal } from './pages/nurse/NursePortal';
import { MidwifePortal } from './pages/midwife/MidwifePortal';
import { ClinicianPortal } from './pages/clinician/ClinicianPortal';
import { LabPortal } from './pages/lab/LabPortal';
import { PharmacyPortal } from './pages/pharmacy/PharmacyPortal';
import { RadiologyPortal } from './pages/radiology/RadiologyPortal';
import { FinancePortal } from './pages/finance/FinancePortal';

// Auth & Landing Pages
import { LandingPage } from './pages/LandingPage';
import { ClientApp } from './v3/app';
import { PatientLogin } from './pages/PatientLogin';

import { PatientForgotPassword } from './pages/PatientForgotPassword';
import { PatientResetPassword } from './pages/PatientResetPassword';
import { PatientVerifyEmail } from './pages/PatientVerifyEmail';
import { StaffLogin } from './pages/StaffLogin';
import { AdminBootstrap } from './pages/AdminBootstrap';

import { StaffApply } from './pages/StaffApply';
import { StaffForgotPassword } from './pages/StaffForgotPassword';

import { Register } from './pages/Register';

import './styles/index.css';
import './styles/components.css';
import './styles/landing.css';
import './styles/portals.css';
import './styles/portal-landing.css';

function DevAuthSettings({ onClose }) {
  const { switchDemoRole, logout } = useAuth();
  const [devRole, setDevRole] = useState('Admin');
  const [applying, setApplying] = useState(false);

  const apply = async () => {
    setApplying(true);
    try {
      await switchDemoRole(devRole);
      window.location.reload();
    } catch (err) {
      alert(err.message || 'Failed to sign in as demo role');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="dev-auth-settings">
      <h1>Dev Auth Settings</h1>
      <p>
        Development-only helper that signs you in through the real backend login
        endpoint so you can reach the dashboards quickly while running `vite`
        locally. It is stripped from production builds.
      </p>
      <fieldset>
        <legend>Dev role</legend>
        <label>
          <select value={devRole} onChange={(e) => setDevRole(e.target.value)} disabled={applying}>
            {['Administrator', 'Doctor', 'Receptionist', 'Patient', 'Nurse', 'Midwife', 'Clinician', 'Laboratory Staff', 'Pharmacy Staff', 'Radiology Staff', 'Admin & Finance'].map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </label>
      </fieldset>
      <div className="dev-auth-actions">
        <button type="button" onClick={apply} disabled={applying}>
          {applying ? 'Signing in…' : 'Sign in as this role'}
        </button>
        <button type="button" onClick={() => { logout(); window.location.reload(); }}>
          Clear session
        </button>
        <button type="button" onClick={onClose}>Back</button>
      </div>
    </div>
  );
}

import { tabsForRole, TAB_META } from './config/navigation';
import { ModuleNotEnabled } from './components/common/ModuleNotEnabled';
export { ROLE_TABS, DEV_ROLE, DEV_TABS } from './config/navigation';

// Small history-based router: keeps the URL in sync so Back/Refresh/shared links work
const usePath = () => {
  const [path, setPath] = useState(() => window.location.pathname);
  const ready = useRef(false);
  useEffect(() => {
    ready.current = true;
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const navigate = useCallback((to, { replace = false } = {}) => {
    if (to === window.location.pathname) return;
    window.history[replace ? 'replaceState' : 'pushState']({}, '', to);
    if (ready.current) setPath(to);
    window.scrollTo(0, 0);
  }, []);
  return [path, navigate];
};

const MainLayout = () => {
  const {
    user,
    loading,
    isDoctor,
    isPatient,
    isNurse,
    isMidwife,
    isClinician,
    isLabStaff,
    isPharmacyStaff,
    isRadiologyStaff,
    isAdminAndFinance,
    logout,
  } = useAuth();
  const [path, navigate] = usePath();
  const [globalSearch, setGlobalSearch] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const appTab = path.startsWith('/app/') ? path.slice('/app/'.length).split('/')[0] : null;
  const allowedTabs = user ? tabsForRole(user.role) : [];
  const firstTab = allowedTabs[0] || null;
  const activeTab = allowedTabs.includes(appTab) ? appTab : firstTab;
  const forbiddenTab = Boolean(user && path.startsWith('/app/') && appTab && !allowedTabs.includes(appTab));

  // Keep unauthenticated users out of /app; do NOT silently rewrite forbidden tabs.
  useEffect(() => {
    if (loading) return;
    if (!user && path.startsWith('/app')) {
      navigate('/login', { replace: true });
      return;
    }
    if (user && path === '/app' && firstTab) {
      navigate(`/app/${firstTab}`, { replace: true });
    }
  }, [user, loading, path, firstTab, navigate]);

  const setActiveTab = useCallback((tab) => {
    navigate(`/app/${tab}`);
    setSidebarOpen(false);
  }, [navigate]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setSidebarOpen(false);
  }, [path]);

  if (loading) {
    return (
      <div className="app-loading">
        <div className="app-loading-spinner" />
        <p>Loading Fidus MC…</p>
      </div>
    );
  }

  // Unauthenticated: landing page, login or register based on the URL
  if (!user) {        // Unified registration (patient + staff toggle)
        if (path === '/register' || path === '/patient/register') {
          return <Register onNavigateLogin={() => navigate('/login')} onNavigateHome={() => navigate('/')} defaultMode="patient" />;
        }
        if (path === '/staff/register') {
          return <Register onNavigateLogin={() => navigate('/staff/login')} onNavigateHome={() => navigate('/')} defaultMode="staff" />;
        }
        if (path === '/login' || path === '/patient/login' || path.startsWith('/app')) {
          return <PatientLogin onNavigateRegister={() => navigate('/register')} onNavigateHome={() => navigate('/')} />;
        }
        if (path === '/patient/forgot-password') {
          return <PatientForgotPassword onNavigateLogin={() => navigate('/login')} onNavigateHome={() => navigate('/')} />;
        }
        if (path === '/patient/reset-password') {
          return <PatientResetPassword onNavigateLogin={() => navigate('/login')} onNavigateHome={() => navigate('/')} />;
        }
        if (path === '/reset-password') {
          return <PatientResetPassword onNavigateLogin={() => navigate('/login')} onNavigateHome={() => navigate('/')} />;
        }
        if (path === '/admin/bootstrap' || path === '/admin/bootstrap/verify') {
          return <AdminBootstrap onNavigateLogin={() => navigate('/staff/login')} onNavigateHome={() => navigate('/')} />;
        }
        if (path === '/verify-email') {
          return <PatientVerifyEmail onNavigateLogin={() => navigate('/login')} onNavigateHome={() => navigate('/')} />;
        }
        // Staff auth routes.
        if (path === '/staff/login') {
          return <StaffLogin onNavigateHome={() => navigate('/')} />;
        }

        if (path === '/staff/apply') {
          return <StaffApply onNavigateHome={() => navigate('/')} />;
        }
        if (path === '/staff/forgot-password') {
          return <StaffForgotPassword onNavigateHome={() => navigate('/')} />;
        }
        if (path === '/dev-settings') {
          if (!import.meta.env.DEV) {
            return <LandingPage onNavigateLogin={() => navigate('/login')} onNavigateRegister={() => navigate('/register')} />;
          }
          return <DevAuthSettings onClose={() => navigate('/')} />;
        }
        return <LandingPage onNavigateLogin={() => navigate('/login')} onNavigateRegister={() => navigate('/register')} />;
  }

  // Fail closed: an unrecognised role gets a clear message, never the admin
  // workspace. New roles must be added to ROLE_TABS before they can sign in.
  if (!allowedTabs.length) {
    return (
      <div className="app-container">
        <div className="main-content">
          <main className="page-body">
            <div className="cp-auth-form-wrap" data-testid="role-not-configured">
              <h1 className="cp-auth-title">Role not configured</h1>
              <p className="cp-auth-sub">
                Your account role ({user.role}) does not have a staff workspace in this portal yet. Contact a
                System Administrator to have the role corrected.
              </p>
              <button type="button" className="cp-btn cp-btn-primary" onClick={logout}>Sign out</button>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (forbiddenTab) {
    return (
      <div className="app-container">
        {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}
        <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <div className="main-content">
          {import.meta.env.DEV && <RoleSwitcher />}
          <Navbar onSearch={setGlobalSearch} searchQuery={globalSearch} onMenuClick={() => setSidebarOpen((open) => !open)} />
          <main className="page-body">
            <div className="cp-auth-form-wrap" data-testid="forbidden-tab">
              <h1 className="cp-auth-title">403 — You do not have access to this page</h1>
              <p className="cp-auth-sub">The page <code>/app/{appTab}</code> is not available for your role ({user.role}).</p>
              <button type="button" className="cp-btn cp-btn-primary" onClick={() => navigate(`/app/${firstTab}`)}>Go to {TAB_META[firstTab]?.label || 'workspace'}</button>
            </div>
          </main>
        </div>
      </div>
    );
  }

  const NOT_ENABLED = new Set(['vitals', 'records', 'antenatal', 'deliveries', 'postnatal', 'diagnoses', 'referrals', 'inventory']);

  const renderActivePortal = () => {
    if (NOT_ENABLED.has(activeTab)) {
      const label = TAB_META[activeTab]?.label || activeTab;
      return <ModuleNotEnabled role={user?.role} tab={activeTab} label={label} />;
    }
    if (isDoctor) return <DoctorPortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isPatient) return <PatientPortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isNurse) return <NursePortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isMidwife) return <MidwifePortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isClinician) return <ClinicianPortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isLabStaff) return <LabPortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isPharmacyStaff) return <PharmacyPortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isRadiologyStaff) return <RadiologyPortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (isAdminAndFinance) return <FinancePortal subTab={activeTab} setSubTab={setActiveTab} />;
    if (user?.role && tabsForRole(user.role).length) return <AdminPortal activeTab={activeTab} setActiveTab={setActiveTab} />;
    return <ModuleNotEnabled role={user?.role} tab={activeTab} label={TAB_META[activeTab]?.label || activeTab} />;
  };

  // Dev-only shadow CMS is now opt-in. By default `vite` renders the real
  // portals so local work exercises the same code that ships.
  const isShadowCms =
    import.meta.env.DEV && import.meta.env.VITE_USE_SHADOW_CMS === 'true';
  if (isShadowCms) {
    return <ClientApp />;
  }
  return (
    <div className="app-container">
      {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="main-content">
        {import.meta.env.DEV && <RoleSwitcher />}
        <Navbar onSearch={setGlobalSearch} searchQuery={globalSearch} onMenuClick={() => setSidebarOpen((open) => !open)} />
        <main className="page-body">{renderActivePortal()}</main>
      </div>
      <ChatBot />
    </div>
  );
};

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <MainLayout />
      </AuthProvider>
    </ToastProvider>
  );
}
