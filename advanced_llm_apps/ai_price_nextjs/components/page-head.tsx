import { Topbar, Tag } from '@/components/shell';
import { EnvPill, FilterBar, KillSwitchButton } from '@/components/client';
import { metaView } from '@/lib/services';
import type { SessionUser } from '@/lib/auth';
import { can } from '@/lib/rbac';
import type { Filters } from '@/lib/analytics';

/**
 * En-tête commun : titre, filtres globaux (période / magasin / origine),
 * pastille d'environnement et kill switch. Les données affichées par la page
 * dépendent **des mêmes filtres** que ceux-ci.
 */
export async function PageHead({
  user, title, subtitle, filters, showStore = true, showFilters = true,
}: {
  user: SessionUser; title: string; subtitle?: string; filters: Filters;
  showStore?: boolean; showFilters?: boolean;
}) {
  const meta = await metaView(filters.env);
  return (
    <Topbar
      title={title}
      subtitle={subtitle}
      right={
        <>
          <EnvPill env={filters.env} />
          <KillSwitchButton active={meta.killSwitch} canUse={can(user.role, 'kill_switch')} />
        </>
      }
    >
      {showFilters && (
        <FilterBar periods={meta.periods} stores={meta.stores as Array<{ id: string; name: string }>} showStore={showStore} />
      )}
      <Tag tone={filters.env === 'prod' ? 'ok' : 'warn'}>
        {filters.env === 'prod' ? 'données de production' : 'données de simulation'}
      </Tag>
    </Topbar>
  );
}
