import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { migrate } from '@/lib/db';
import { seedDemo } from '@/lib/seed';
import { LoginForm } from './form';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const user = await currentUser();
  if (user) redirect('/dashboard');
  // Première visite : schéma appliqué et jeu de démonstration créé (idempotent).
  await migrate();
  await seedDemo(false);
  return (
    <div className="login">
      <div className="card">
        <div className="brand" style={{ padding: 0 }}>
          <div className="logo">A</div>
          <div>
            <b>AiPrice</b>
            <small>Cockpit unifié V1 + V2</small>
          </div>
        </div>
        <h1>Connexion</h1>
        <p>
          BI exécutive, exécution par agents IA et gouvernance sur un modèle de données unique
          (PostgreSQL). Les données de démonstration et de connecteurs sont strictement séparées.
        </p>
        <LoginForm />
        <div className="hr" />
        <div className="dim" style={{ fontSize: 11.5, lineHeight: 1.7 }}>
          Comptes de démonstration (mot de passe <span className="mono">aiprice</span>) :<br />
          <span className="mono">yasmine@aiprice.io</span> (owner) · <span className="mono">karim@aiprice.io</span> (analyst)<br />
          <span className="mono">lucie@aiprice.io</span> (operator) · <span className="mono">board@aiprice.io</span> (viewer)
        </div>
      </div>
    </div>
  );
}
