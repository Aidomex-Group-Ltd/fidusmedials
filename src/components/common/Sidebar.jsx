import React from 'react';
import { LogOut, Shield } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { TAB_META, tabsForRole, metaForRole } from '../../config/navigation';

export const Sidebar = ({ activeTab, setActiveTab, isOpen = false, onClose }) => {
  const { user, logout } = useAuth();
  const role = user?.role || '';
  const tabs = tabsForRole(role);
  const roleMeta = metaForRole(role) || { title: 'Staff account', icon: Shield, badge: 'No workspace' };
  const PortalIcon = roleMeta.icon || Shield;

  return (
    <aside className={`app-sidebar ${isOpen ? 'is-open' : ''}`} aria-label="Primary navigation" data-testid="sidebar">
      <div className="sidebar-brand">
        <div className="brand-icon-wrapper"><PortalIcon size={22} /></div>
        <div className="brand-text">
          <span className="brand-title">Fidus MC</span>
          <span className="brand-badge">{roleMeta.badge}</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        <div className="nav-section-title">{roleMeta.title}</div>
        {tabs.map((tabId) => {
          const meta = TAB_META[tabId] || { label: tabId, icon: Shield };
          const Icon = meta.icon || Shield;
          const isActive = activeTab === tabId;
          return (
            <button
              key={tabId}
              data-testid={`nav-${tabId}`}
              data-tab={tabId}
              className={`nav-item ${isActive ? 'active' : ''}`}
              onClick={() => {
                setActiveTab(tabId);
                onClose?.();
              }}
            >
              <Icon className="nav-item-icon" />
              <span>{meta.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <div className="user-profile-widget">
          <img
            src={user?.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&q=80&w=150'}
            alt="User avatar"
            className="user-avatar"
          />
          <div className="user-info">
            <div className="user-name">{user?.name || 'Guest User'}</div>
            <div className="user-role-tag">{user?.role || 'Visitor'} • {user?.department || 'Care'}</div>
          </div>
          <button onClick={logout} title="Sign Out" style={{ color: '#94a3b8', padding: '0.4rem', cursor: 'pointer' }}>
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
};
