import Link from 'next/link';

export default function SignUp() {
  return (
    <main className="page">
      <h1 className="topbar h1">Create account</h1>

      <p className="muted">
        Welcome to Twiggy Genie. Let's set up your profile so we can order food safely.
      </p>

      <form className="card" style={{ maxWidth: '420px' }}>
        <h2 style={{ marginTop: 0 }}>Personal details</h2>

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

        <h2 style={{ marginTop: 24, marginBottom: 12 }}>Location &amp; diet</h2>

        <div className="two-col">
          <div className="inline-form">
            <label htmlFor="city">City</label>
            <input type="text" id="city" placeholder="Bengaluru" required />
          </div>

          <div className="inline-form">
            <label htmlFor="diet">Diet</label>
            <select id="diet" required>
              <option value="veg">Veg</option>
              <option value="nonveg">Non-veg</option>
              <option value="jain">Jain</option>
              <option value="eggetarian">Eggetarian</option>
            </select>
          </div>
        </div>

        <div className="stack">
          <div className="inline-form">
            <label htmlFor="allergies">Allergies</label>
            <div className="chips">
              <label className="chip">
                <input type="checkbox" name="allergy" value="peanut" /> Peanut
              </label>
              <label className="chip">
                <input type="checkbox" name="allergy" value="tree_nut" />
                Tree nut
              </label>
              <label className="chip">
                <input type="checkbox" name="allergy" value="soy" /> Soy
              </label>
              <label className="chip">
                <input type="checkbox" name="allergy" value="dairy" /> Dairy
              </label>
              <label className="chip">
                <input type="checkbox" name="allergy" value="gluten" /> Gluten
              </label>
              <label className="chip">
                <input type="checkbox" name="allergy" value="egg" /> Egg
              </label>
              <label className="chip">
                <input type="checkbox" name="allergy" value="shellfish" /> Shellfish
              </label>
            </div>
          </div>

          <div className="inline-form">
            <label htmlFor="budget">Default budget (₹)</label>
            <input
              type="number"
              id="budget"
              placeholder="e.g. 500"
              defaultValue="500"
            />
            <span className="muted">₹</span>
          </div>
        </div>
      </form>

      <div className="stack" style={{ marginTop: 24 }}>
        <button
          type="submit"
          className="primary"
          style={{ width: '100%', background: 'var(--chilli)', color: '#fff', borderColor: 'var(--chilli)' }}
        >
          Create account
        </button>
      </div>

      <p className="muted" style={{ marginTop: 24 }}>
        Already have an account? <Link href="/login" className="link-button" style={{ textDecoration: 'underline', color: 'var(--chilli)' }}>
          Log in
        </Link>
      </p>
    </main>
  );
}
