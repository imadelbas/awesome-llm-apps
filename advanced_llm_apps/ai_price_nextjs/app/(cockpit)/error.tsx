'use client';

import Link from 'next/link';

/** Erreur de page (dont refus RBAC) : message explicite, jamais silencieux. */
export default function CockpitError({ error }: { error: Error & { digest?: string } }) {
  const status = (error as { status?: number }).status;
  return (
    <div className="content">
      <div className="card" style={{ maxWidth: 620 }}>
        <h3 style={{ marginTop: 0 }}>{status === 403 ? 'Accès refusé' : 'Une erreur est survenue'}</h3>
        <p className="muted" style={{ fontSize: 13 }}>{error.message}</p>
        <p className="dim" style={{ fontSize: 12 }}>
          Le contrôle des permissions est effectué côté serveur : le rôle de votre compte ne couvre pas ce module.
          Chaque refus est journalisé dans le journal d’audit.
        </p>
        <Link className="btn" href="/dashboard">Retour au tableau de bord</Link>
      </div>
    </div>
  );
}
