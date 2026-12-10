import type { ReactNode } from 'react';

export const NAV: Array<{ group: string; items: Array<{ href: string; label: string; ico: string; module: string }> }> = [
  {
    group: 'Pilotage',
    items: [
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
];

export function Topbar({
  title, subtitle, right, children,
}: {
  title: string; subtitle?: string; right?: ReactNode; children?: ReactNode;
}) {
  return (
    <header className="topbar">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="sub">{subtitle}</div>}
      </div>
      <div className="spacer" />
      {children}
      {right}
    </header>
  );
}

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card">
      {(title || action) && (
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          {title && <h3 style={{ margin: 0 }}>{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

export function Tag({ tone = '', children }: { tone?: 'ok' | 'warn' | 'err' | 'info' | 'violet' | ''; children: ReactNode }) {
  return <span className={`tag ${tone}`}>{children}</span>;
}

export function StatusTag({ status }: { status: string }) {
  const map: Record<string, { tone: 'ok' | 'warn' | 'err' | 'info' | 'violet' | ''; label: string }> = {
    ok: { tone: 'ok', label: 'opérationnel' },
    degraded: { tone: 'warn', label: 'dégradé' },
    error: { tone: 'err', label: 'en erreur' },
    disconnected: { tone: 'err', label: 'déconnecté' },
    not_configured: { tone: '', label: 'non configuré' },
    active: { tone: 'ok', label: 'actif' },
    paused: { tone: 'warn', label: 'en pause' },
    draft: { tone: '', label: 'brouillon' },
    running: { tone: 'info', label: 'en cours' },
    awaiting_approval: { tone: 'warn', label: 'en attente d’approbation' },
    waiting_approval: { tone: 'warn', label: 'en attente d’approbation' },
    success: { tone: 'ok', label: 'succès' },
    failed: { tone: 'err', label: 'échec' },
    simulated: { tone: 'violet', label: 'simulé' },
    pending: { tone: 'warn', label: 'en attente' },
    approved: { tone: 'ok', label: 'approuvé' },
    rejected: { tone: 'err', label: 'refusé' },
    changes_requested: { tone: 'warn', label: 'modifications demandées' },
    done: { tone: 'ok', label: 'terminée' },
    cancelled: { tone: '', label: 'annulée' },
    todo: { tone: '', label: 'à faire' },
    doing: { tone: 'info', label: 'en cours' },
    review: { tone: 'warn', label: 'en revue' },
    open: { tone: 'warn', label: 'ouvert' },
    ai_drafted: { tone: 'info', label: 'brouillon IA' },
    escalated: { tone: 'err', label: 'escaladé' },
    closed: { tone: '', label: 'clos' },
  };
  const entry = map[status] ?? { tone: '' as const, label: status };
  return <span className={`tag ${entry.tone}`}>{entry.label}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Banner({ tone = '', children }: { tone?: '' | 'err'; children: ReactNode }) {
  return <div className={`banner ${tone}`}>{children}</div>;
}
