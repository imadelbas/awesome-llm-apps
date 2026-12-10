/**
 * Matrice de permissions — module **client-safe** (aucune dépendance Node),
 * partagé par le serveur (`lib/auth.ts`) et l'affichage (navigation).
 * Le contrôle qui fait foi reste celui du serveur.
 */
export const PERMISSIONS: Record<string, string[]> = {
  owner: ['*'],
  admin: ['dashboard', 'analytics', 'finance', 'ads', 'bi', 'agents', 'missions', 'workflows',
    'operations', 'integrations', 'reports', 'approvals', 'team', 'kill_switch', 'store_admin'],
  manager: ['dashboard', 'analytics', 'finance', 'ads', 'bi', 'agents', 'missions', 'workflows',
    'operations', 'integrations', 'reports', 'approvals', 'store_admin'],
  analyst: ['dashboard', 'analytics', 'finance', 'ads', 'bi', 'reports'],
  operator: ['dashboard', 'operations', 'agents', 'missions', 'workflows', 'approvals'],
  viewer: ['dashboard', 'analytics', 'reports'],
};

export function can(role: string, module: string): boolean {
  const perms = PERMISSIONS[role] ?? [];
  return perms.includes('*') || perms.includes(module);
}


export const ROLES = Object.keys(PERMISSIONS);
