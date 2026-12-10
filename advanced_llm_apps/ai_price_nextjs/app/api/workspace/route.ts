import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { audit } from '@/lib/audit';
import { getWorkspace, saveWorkspace, kpiPrefs, saveKpiPrefs, KPI_LIBRARY } from '@/lib/workspace';

/** Paramètres de l'entreprise et KPI du cockpit. */

export const GET = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'dashboard');
  const [workspace, prefs] = await Promise.all([getWorkspace(env), kpiPrefs(env)]);
  return json({ workspace, prefs, library: KPI_LIBRARY, role: user.role });
});

const WorkspaceSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  currency: z.string().min(1).max(8).optional(),
  monthlyFixedCosts: z.number().min(0).max(100_000_000).optional(),
  targetMarginPct: z.number().min(0).max(100).optional(),
  targetRoas: z.number().min(0).max(100).optional(),
  cashBalance: z.number().min(0).max(1_000_000_000).optional(),
});

const PrefsSchema = z.object({
  kpis: z.array(z.object({
    key: z.string().min(1).max(40),
    target: z.number().nullable().optional(),
  })).min(1).max(8),
});

// Un seul schéma (pas d'union) : sinon Zod retient la première branche et
// supprime silencieusement `workspace`/`kpis` (bug de mise à jour silencieuse).
const PatchSchema = WorkspaceSchema.extend({
  workspace: WorkspaceSchema.optional(),
  kpis: PrefsSchema.shape.kpis.optional(),
});

export const PATCH = route(async (req: NextRequest) => {
  // Les paramètres engagent l'entreprise : permission `team` (owner/admin).
  const { user, env } = await ctx(req, 'team');
  const parsed = PatchSchema.safeParse(await body(req));
  if (!parsed.success) {
    return json({ error: 'paramètres invalides', details: parsed.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`), status: 400 }, { status: 400 });
  }
  const { workspace: nested, kpis: prefsInput, ...flat } = parsed.data;
  const workspaceInput = nested ?? flat;

  const before = await getWorkspace(env);
  const workspace = await saveWorkspace(env, user.id, workspaceInput as never);
  const prefs = prefsInput ? await saveKpiPrefs(env, prefsInput) : await kpiPrefs(env);

  const changes: string[] = [];
  if (workspace.name !== before.name) changes.push(`nom « ${workspace.name} »`);
  if (workspace.monthlyFixedCosts !== before.monthlyFixedCosts) changes.push(`coûts fixes ${workspace.monthlyFixedCosts}`);
  if (workspace.cashBalance !== before.cashBalance) changes.push(`trésorerie ${workspace.cashBalance}`);
  if (workspace.targetMarginPct !== before.targetMarginPct) changes.push(`objectif marge ${workspace.targetMarginPct} %`);
  if (prefsInput) changes.push(`KPI : ${prefs.map((p) => p.key).join(', ')}`);
  await audit(env, user.id, 'workspace.update', 'workspace', changes.join(' · ') || 'aucun changement');

  return json({ workspace, prefs });
});
