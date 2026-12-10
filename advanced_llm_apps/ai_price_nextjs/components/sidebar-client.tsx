'use client';

/** Navigation latérale : l'entrée active est déduite de l'URL courante. */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { SessionUser } from '@/lib/auth';
import { can } from '@/lib/rbac';

export const NAV = [
  {
    group: 'Pilotage',
    items: [
      { href: '/mon-cockpit', label: 'Mon cockpit', ico: '★', module: 'dashboard' },
      { href: '/dashboard', label: 'Tableau de bord', ico: '◈', module: 'dashboard' },
      { href: '/analytics', label: 'Analytique revenus', ico: '▤', module: 'analytics' },
      { href: '/finance', label: 'Centre financier', ico: '€', module: 'finance' },
      { href: '/ads', label: 'Publicité', ico: '◎', module: 'ads' },
      { href: '/bi', label: 'Business Intelligence', ico: '✦', module: 'bi' },
    ],
  },
  {
    group: 'Business',
    items: [
      { href: '/stores', label: 'Magasins & marques', ico: '▦', module: 'dashboard' },
      { href: '/operations', label: 'Opérations', ico: '▣', module: 'operations' },
      { href: '/integrations', label: 'Intégrations', ico: '⇄', module: 'integrations' },
      { href: '/import', label: 'Import de données', ico: '⭱', module: 'integrations' },
      { href: '/reports', label: 'Reporting', ico: '▧', module: 'reports' },
    ],
  },
  {
    group: 'Exécution IA',
    items: [
      { href: '/agents', label: 'Agents IA', ico: '◆', module: 'agents' },
      { href: '/missions', label: 'Mission Control', ico: '➤', module: 'missions' },
      { href: '/workflows', label: 'Automatisation', ico: '⠿', module: 'workflows' },
    ],
  },
  {
    group: 'Gouvernance',
    items: [
      { href: '/approvals', label: 'Approbations', ico: '✓', module: 'approvals' },
      { href: '/team', label: 'Équipe & RBAC', ico: '☺', module: 'team' },
      { href: '/audit', label: 'Journal d’audit', ico: '▤', module: 'team' },
    ],
  },
] as const;

export function Sidebar({ user, pendingApprovals }: { user: SessionUser; pendingApprovals: number }) {
  const pathname = usePathname();
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="logo">A</div>
        <div>
          <b>AiPrice</b>
          <small>Cockpit unifié</small>
        </div>
      </div>
      {NAV.map((section) => {
        const items = section.items.filter((i) => can(user.role, i.module));
        if (!items.length) return null;
        return (
          <div key={section.group}>
            <div className="nav-group">{section.group}</div>
            {items.map((item) => (
              <Link key={item.href} href={item.href} className={`nav-item ${pathname === item.href ? 'active' : ''}`}>
                <span className="ico">{item.ico}</span>
                {item.label}
                {item.href === '/approvals' && pendingApprovals > 0 && <span className="badge">{pendingApprovals}</span>}
              </Link>
            ))}
          </div>
        );
      })}
      <div style={{ marginTop: 'auto', padding: '12px 8px 0' }}>
        <div className="dim" style={{ fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase' }}>
          {user.name} · {user.role}
        </div>
        <form action="/api/auth/logout" method="post" style={{ marginTop: 8 }}>
          <button className="btn sm ghost" type="submit">Déconnexion</button>
        </form>
      </div>
    </aside>
  );
}
