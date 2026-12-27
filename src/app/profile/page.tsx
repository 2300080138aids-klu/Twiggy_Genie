'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ALLERGEN_VOCABULARY } from '@/domain/types';

interface ProfileData {
  addressLine: string;
  city: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  unverifiedAllergens: string[];
  defaultBudget: number | null;
}

interface TokenInfo {
  id: string;
  name: string;
  createdAt: number;
  revokedAt: number | null;
}

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

export default function ProfilePage() {
  const [email, setEmail] = useState('');
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [profile, setProfile] = useState<ProfileData>({
    addressLine: '',
    city: 'Bengaluru',
    diet: 'veg',
    allergens: [],
    unverifiedAllergens: [],
    defaultBudget: null,
  });
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenName, setTokenName] = useState('Claude Desktop');

  async function loadAccount() {
    const res = await fetch('/api/auth/me');
    if (!res.ok) { setReady(true); return; }
    const data = await res.json();
    setEmail(data.profile.email);
    setProfile(data.profile);
    const tokenRes = await fetch('/api/tokens');
    if (tokenRes.ok) setTokens((await tokenRes.json()).tokens);
    setReady(true);
  }

  useEffect(() => { void loadAccount(); }, []);

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    const res = await fetch(`/api/auth/${mode}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: authEmail, password }),
    });
    const body = await res.json();
    if (!res.ok) { setMessage(body.message ?? 'Authentication failed.'); return; }
    await loadAccount();
  }

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    const res = await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        address_line: profile.addressLine,
        city: profile.city,
        diet: profile.diet,
        allergens: profile.allergens,
        unverified_allergens: profile.unverifiedAllergens,
        default_budget: profile.defaultBudget,
      }),
    });
    const body = await res.json();
    setMessage(res.ok ? 'Profile saved.' : (body.message ?? 'Could not save profile.'));
    if (res.ok) await loadAccount();
  }

  async function createToken(event: React.FormEvent) {
    event.preventDefault();
    const res = await fetch('/api/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: tokenName }),
    });
    const body = await res.json();
    if (res.ok) { setNewToken(body.token); await loadAccount(); }
    else setMessage(body.message ?? 'Could not create token.');
  }

  async function revokeToken(id: string) {
    await fetch('/api/tokens', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    await loadAccount();
  }

  if (!ready) return <main className="page"><p>Loading…</p></main>;

  return (
    <main className="page">
      <header className="topbar">
        <Link href="/">← Back to Genie</Link>
        <h1>Profile &amp; MCP tokens</h1>
      </header>

      {!email ? (
        <section className="card">
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'login'} onClick={() => setMode('login')}>Log in</button>
            <button type="button" role="tab" aria-selected={mode === 'signup'} onClick={() => setMode('signup')}>Sign up</button>
          </div>
          <form onSubmit={submitAuth} className="stack">
            <label>Email <input type="email" required value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} /></label>
            <label>Password <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <button type="submit" className="primary">{mode === 'login' ? 'Log in' : 'Create account'}</button>
          </form>
        </section>
      ) : (
        <div className="two-col">
          <section className="card">
            <h2>Your details</h2>
            <p className="muted">{email}</p>
            <form onSubmit={saveProfile} className="stack">
              <label>Delivery address
                <input required value={profile.addressLine} onChange={(e) => setProfile({ ...profile, addressLine: e.target.value })} />
              </label>
              <label>City
                <select value={profile.city} onChange={(e) => setProfile({ ...profile, city: e.target.value })}>
                  {CITIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>Diet
                <select value={profile.diet} onChange={(e) => setProfile({ ...profile, diet: e.target.value as ProfileData['diet'] })}>
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-vegetarian</option>
                </select>
              </label>
              <fieldset>
                <legend>Allergens</legend>
                <div className="chips">
                  {ALLERGEN_VOCABULARY.map((a) => (
                    <label key={a} className="chip">
                      <input type="checkbox" checked={profile.allergens.includes(a)}
                        onChange={(e) => setProfile({
                          ...profile,
                          allergens: e.target.checked
                            ? [...profile.allergens, a]
                            : profile.allergens.filter((x) => x !== a),
                        })} />
                      {a.replace('_', ' ')}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label>Default budget (₹, optional)
                <input type="number" min={1} value={profile.defaultBudget ?? ''}
                  onChange={(e) => setProfile({ ...profile, defaultBudget: e.target.value ? Number(e.target.value) : null })} />
              </label>
              <button type="submit" className="primary">Save profile</button>
            </form>
            <button type="button" className="link-button" onClick={async () => {
              await fetch('/api/auth/logout', { method: 'POST' });
              setEmail(''); setTokens([]);
            }}>Log out</button>
          </section>

          <section className="card">
            <h2>MCP tokens</h2>
            <p className="muted">Use a bearer token in Claude Desktop, Cursor or MCP Inspector.</p>
            <form onSubmit={createToken} className="inline-form">
              <label>Name <input value={tokenName} onChange={(e) => setTokenName(e.target.value)} /></label>
              <button type="submit">Create token</button>
            </form>
            {newToken && (
              <div className="token-box" role="status">
                <strong>Copy this token now — it is shown once:</strong>
                <code>{newToken}</code>
              </div>
            )}
            <ul className="token-list">
              {tokens.map((t) => (
                <li key={t.id}>
                  <span>{t.name} {t.revokedAt ? '(revoked)' : ''}</span>
                  {!t.revokedAt && <button type="button" onClick={() => void revokeToken(t.id)}>Revoke</button>}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
      {message && <p role="status" className="message">{message}</p>}
    </main>
  );
}
