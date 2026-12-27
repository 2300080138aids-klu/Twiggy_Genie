import Link from 'next/link';

export default function Login() {
  return (
    <main className="page">
      <h1 className="topbar h1">Log in</h1>

      <p className="muted">
        Welcome back. Enter your email and password to continue.
      </p>

      <form className="card" style={{ maxWidth: '420px' }}>
        <h2 style={{ marginTop: 0 }}>Login</h2>

        <div className="stack">
          <div className="inline-form">
            <label htmlFor="email">Email address</label>
            <input
              type="email"
              id="email"
              placeholder="you@example.com"
              required
            />
          </div>

          <div className="inline-form">
            <label htmlFor="password">Password</label>
            <input
              type="password"
              id="password"
              placeholder="••••••••"
              required
            />
          </div>
        </div>

        <div className="stack" style={{ marginTop: 24 }}>
          <button
            type="submit"
            className="primary"
            style={{ width: '100%', background: 'var(--chilli)', color: '#fff', borderColor: 'var(--chilli)' }}
          >
            Log in
          </button>
        </div>

        <p className="muted" style={{ marginTop: 16 }}>
          Don't have an account? <Link href="/signup" className="link-button" style={{ textDecoration: 'underline', color: 'var(--chilli)' }}>
            Create account
          </Link>
        </p>
      </form>
    </main>
  );
}
