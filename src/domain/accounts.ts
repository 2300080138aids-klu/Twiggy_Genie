import {
  generateToken,
  hashPassword,
  hashToken,
  newId,
  verifyPassword,
} from './auth';
import { normaliseAllergenInput } from './allergen';
import { DomainError } from './errors';
import { cityCentre } from './language';
import type { Store } from './store';
import type { EvalTokenInput, LoginInput, ProfileInput, SignupInput } from './schemas';
import type { Allergen, Profile } from './types';

const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

export interface AuthIdentity {
  userId: string;
  sessionTokenHash?: string;
  bearerTokenHash?: string;
}

export class AccountService {
  constructor(private readonly store: Store) {}

  private async requireUser(userId: string) {
    const user = await this.store.findUserById(userId);
    if (!user) throw new DomainError('AUTH_REQUIRED', 'Account not found.', 'Sign up or log in again.');
    return user;
  }

  async signup(input: SignupInput, key: string): Promise<{ identity: AuthIdentity; sessionToken: string }> {
    await this.store.checkRateLimit(`signup:${key}`, 20, 10 * 60_000, Date.now());
    const email = input.email.toLowerCase().trim();
    if (await this.store.findUserByEmail(email)) {
      throw new DomainError('AUTH_REQUIRED', 'An account with that email already exists.', 'Log in instead.');
    }
    const userId = newId('usr_');
    await this.store.createUser({
      id: userId,
      email,
      passwordHash: hashPassword(input.password),
      createdAt: Date.now(),
    });
    return this.createSessionFor(userId);
  }

  async login(input: LoginInput, key: string): Promise<{ identity: AuthIdentity; sessionToken: string }> {
    const email = input.email.toLowerCase().trim();
    await this.store.checkRateLimit(`login:${key}:${email}`, 5, 15 * 60_000, Date.now());
    const user = await this.store.findUserByEmail(email);
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new DomainError(
        'AUTH_REQUIRED',
        'Incorrect email or password.',
        'Check your credentials or sign up for a new account.',
      );
    }
    return this.createSessionFor(user.id);
  }

  private async createSessionFor(userId: string) {
    const sessionToken = generateToken('sess_');
    const tokenHash = hashToken(sessionToken);
    const now = Date.now();
    await this.store.createSession({
      tokenHash,
      userId,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    });
    return { identity: { userId, sessionTokenHash: tokenHash }, sessionToken };
  }

  async logout(identity: AuthIdentity): Promise<void> {
    if (identity.sessionTokenHash) await this.store.deleteSession(identity.sessionTokenHash);
  }

  /** Identity comes only from a session cookie or a bearer token — never from tool args. */
  async resolveSession(sessionToken: string | undefined): Promise<AuthIdentity | null> {
    if (!sessionToken) return null;
    const tokenHash = hashToken(sessionToken);
    const session = await this.store.getSession(tokenHash);
    if (!session) return null;
    return { userId: session.userId, sessionTokenHash: tokenHash };
  }

  async resolveBearer(bearerToken: string | undefined): Promise<AuthIdentity | null> {
    if (!bearerToken) return null;
    const tokenHash = hashToken(bearerToken);
    const token = await this.store.getMcpTokenByHash(tokenHash);
    if (!token) return null;
    return { userId: token.userId, bearerTokenHash: tokenHash };
  }

  async getProfile(userId: string): Promise<Profile> {
    const profile = await this.store.getProfile(userId);
    if (!profile) throw new DomainError('AUTH_REQUIRED', 'Profile not found.', 'Sign up again.');
    return profile;
  }

  async updateProfile(userId: string, input: ProfileInput): Promise<Profile> {
    await this.requireUser(userId);
    const centre = cityCentre(input.city);
    const profile: Profile = {
      userId,
      email: (await this.requireUser(userId)).email,
      addressLine: input.address_line,
      lat: input.lat ?? centre.lat,
      lng: input.lng ?? centre.lng,
      city: input.city,
      diet: input.diet,
      allergens: input.allergens,
      unverifiedAllergens: input.unverified_allergens,
      defaultBudget: input.default_budget,
      updatedAt: Date.now(),
    };
    await this.store.saveProfile(profile);
    return profile;
  }

  async createMcpToken(userId: string, name: string): Promise<{ id: string; token: string; name: string; createdAt: number }> {
    await this.requireUser(userId);
    const token = generateToken('tg_');
    const record = {
      id: newId('tok_'),
      userId,
      name: name.trim().slice(0, 60) || 'MCP token',
      tokenHash: hashToken(token),
      createdAt: Date.now(),
      revokedAt: null,
    };
    await this.store.createMcpToken(record);
    return { id: record.id, token, name: record.name, createdAt: record.createdAt };
  }

  async listMcpTokens(userId: string) {
    await this.requireUser(userId);
    return (await this.store.listMcpTokens(userId)).map((t) => ({
      id: t.id,
      name: t.name,
      createdAt: t.createdAt,
      revokedAt: t.revokedAt,
    }));
  }

  async revokeMcpToken(userId: string, tokenId: string): Promise<void> {
    const ok = await this.store.revokeMcpToken(tokenId, userId);
    if (!ok) {
      throw new DomainError('AUTH_REQUIRED', 'Token not found.', 'Choose a token from your profile page.');
    }
  }

  /** POST /api/eval/token: fresh user with the given profile, address at city centre. */
  async createEvalUser(input: EvalTokenInput, key: string): Promise<string> {
    await this.store.checkRateLimit(`eval_token:${key}`, 20, 10 * 60_000, Date.now());
    const userId = newId('usr_');
    const email = `${userId}@eval.twiggy.local`;
    await this.store.createUser({
      id: userId,
      email,
      passwordHash: hashPassword(generateToken('pw_')),
      createdAt: Date.now(),
    });
    const centre = cityCentre(input.profile.city);
    const normalised = normaliseAllergenInput(input.profile.allergens);
    const profile: Profile = {
      userId,
      email,
      addressLine: `${input.profile.city} City Centre`,
      lat: centre.lat,
      lng: centre.lng,
      city: input.profile.city,
      diet: input.profile.diet,
      allergens: normalised.known as Allergen[],
      unverifiedAllergens: normalised.unverified,
      defaultBudget: input.profile.budget ?? null,
      updatedAt: Date.now(),
    };
    await this.store.saveProfile(profile);
    const token = generateToken('tg_');
    await this.store.createMcpToken({
      id: newId('tok_'),
      userId,
      name: 'eval token',
      tokenHash: hashToken(token),
      createdAt: Date.now(),
      revokedAt: null,
    });
    return token;
  }
}
