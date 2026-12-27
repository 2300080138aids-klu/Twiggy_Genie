import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore } from '@/db/memory-store';
import { AccountService } from '@/domain/accounts';
import { hashPassword, hashToken, verifyPassword } from '@/domain/auth';
import { DomainError } from '@/domain/errors';
import { getStore, setStore } from '@/db';

describe('Phase 1: auth, profiles, tokens, eval token', () => {
  let store: MemoryStore;
  let accounts: AccountService;

  beforeEach(() => {
    store = new MemoryStore();
    setStore(store);
    accounts = new AccountService(store);
  });

  it('hashes passwords with scrypt and never stores plaintext', () => {
    const hash = hashPassword('correct horse battery');
    expect(hash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(verifyPassword('correct horse battery', hash)).toBe(true);
    expect(verifyPassword('wrong password', hash)).toBe(false);
  });

  it('rejects a wrong password and accepts the right one', async () => {
    await accounts.signup({ email: 'Asha@Example.com', password: 'password123' }, 'ip-1');
    await expect(
      accounts.login({ email: 'asha@example.com', password: 'wrong' }, 'ip-1'),
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    const ok = await accounts.login({ email: 'asha@example.com', password: 'password123' }, 'ip-1');
    expect(ok.identity.userId).toMatch(/^usr_/);
    expect(ok.sessionToken).toMatch(/^sess_/);
  });

  it('stores only hashed session and bearer tokens', async () => {
    const { identity, sessionToken } = await accounts.signup({ email: 'b@example.com', password: 'password123' }, 'ip-2');
    expect(await accounts.resolveSession(sessionToken)).toEqual(identity);
    expect(await accounts.resolveSession('sess_bogus')).toBeNull();
    const stored = [...(store as unknown as { sessions: Map<string, unknown> }).sessions.keys()];
    expect(stored).toContain(hashToken(sessionToken));
    expect(stored).not.toContain(sessionToken);

    const created = await accounts.createMcpToken(identity.userId, 'Claude Desktop');
    expect(created.token).toMatch(/^tg_/);
    expect((await accounts.resolveBearer(created.token))?.userId).toBe(identity.userId);
    const tokenRows = [...(store as unknown as { tokens: Map<string, { tokenHash: string }> }).tokens.values()];
    expect(tokenRows.some((t) => t.tokenHash === hashToken(created.token))).toBe(true);
    expect(tokenRows.some((t) => t.tokenHash === created.token)).toBe(false);
  });

  it('supports profile editing including address, diet, allergens and budget', async () => {
    const { identity } = await accounts.signup({ email: 'c@example.com', password: 'password123' }, 'ip-3');
    const updated = await accounts.updateProfile(identity.userId, {
      address_line: '12 MG Road',
      lat: 12.975,
      lng: 77.606,
      city: 'Bengaluru',
      diet: 'jain',
      allergens: ['peanut', 'tree_nut'],
      unverified_allergens: [],
      default_budget: 350,
    });
    expect(updated.city).toBe('Bengaluru');
    expect(updated.diet).toBe('jain');
    expect(updated.allergens).toEqual(['peanut', 'tree_nut']);
    expect(updated.defaultBudget).toBe(350);
    expect((await accounts.getProfile(identity.userId)).addressLine).toBe('12 MG Road');
  });

  it('creates and revokes MCP tokens scoped to the owner', async () => {
    const a = await accounts.signup({ email: 'a@example.com', password: 'password123' }, 'ip-4');
    const b = await accounts.signup({ email: 'b@example.com', password: 'password123' }, 'ip-5');
    const token = await accounts.createMcpToken(a.identity.userId, 'Cursor');
    expect((await accounts.listMcpTokens(a.identity.userId)).length).toBe(1);
    expect((await accounts.listMcpTokens(b.identity.userId)).length).toBe(0);
    await expect(accounts.revokeMcpToken(b.identity.userId, token.id)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    await accounts.revokeMcpToken(a.identity.userId, token.id);
    expect(await accounts.resolveBearer(token.token)).toBeNull();
  });

  it('eval token creates a fresh user with profile and city-centre address', async () => {
    const token = await accounts.createEvalUser(
      { profile: { diet: 'veg', allergens: ['peanut', 'nuts'], city: 'Pune', budget: 300 } },
      'ip-6',
    );
    const identity = await accounts.resolveBearer(token);
    expect(identity).not.toBeNull();
    const profile = await accounts.getProfile(identity!.userId);
    expect(profile.city).toBe('Pune');
    expect(profile.addressLine).toBe('Pune City Centre');
    expect(profile.lat).toBeCloseTo(18.5204, 4);
    expect(profile.lng).toBeCloseTo(73.8567, 4);
    expect(profile.allergens).toEqual(['peanut', 'tree_nut']);
    expect(profile.defaultBudget).toBe(300);
  });

  it('rate-limits failed logins', async () => {
    await accounts.signup({ email: 'rate@example.com', password: 'password123' }, 'ip-7');
    for (let i = 0; i < 5; i++) {
      await expect(
        accounts.login({ email: 'rate@example.com', password: 'wrong' }, 'ip-7'),
      ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    }
    await expect(
      accounts.login({ email: 'rate@example.com', password: 'password123' }, 'ip-7'),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('getStore seeds the dataset when DATABASE_URL is absent', async () => {
    expect(getStore()).toBe(store);
    setStore(undefined);
    const datasetStore = getStore();
    expect((await datasetStore.listRestaurants('Bengaluru')).length).toBeGreaterThan(0);
    expect(await datasetStore.getDish('D0001')).not.toBeNull();
  });

  it('DomainError always carries a stable code and next step', () => {
    const error = new DomainError('ALLERGEN_BLOCKED', 'Blocked', 'Choose another dish.');
    expect(error.toJSON()).toEqual({
      code: 'ALLERGEN_BLOCKED',
      message: 'Blocked',
      next_step: 'Choose another dish.',
    });
  });
});
