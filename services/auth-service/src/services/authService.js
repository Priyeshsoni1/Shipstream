import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { errors } from '@shipstream/common';
import { signAccessToken } from '@shipstream/auth-middleware';
import { generateRefreshToken, hashRefreshToken, refreshExpiry, ttlToSeconds } from './tokens.js';

// Pre-computed hash so login takes the same time whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync('timing-safe-dummy-password', 10);

const toPublicUser = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  createdAt: u.created_at,
});

/**
 * @param {{
 *   knex: import('knex').Knex,
 *   users: ReturnType<typeof import('../repositories/userRepository.js').createUserRepository>,
 *   refreshTokens: ReturnType<typeof import('../repositories/refreshTokenRepository.js').createRefreshTokenRepository>,
 *   config: ReturnType<typeof import('../config.js').loadAuthConfig>,
 *   logger: import('pino').Logger,
 * }} deps
 */
export function createAuthService({ knex, users, refreshTokens, config, logger }) {
  const accessTtlSeconds = ttlToSeconds(config.accessTokenTtl);

  async function issueTokens(user, trx = knex) {
    const refreshToken = generateRefreshToken();
    const id = randomUUID();
    await refreshTokens.insert(
      {
        id,
        user_id: user.id,
        token_hash: hashRefreshToken(refreshToken),
        expires_at: refreshExpiry(config.refreshTokenTtlDays),
      },
      trx,
    );
    const accessToken = signAccessToken(user, { secret: config.jwtSecret, expiresIn: accessTtlSeconds });
    return { id, tokens: { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: accessTtlSeconds } };
  }

  return {
    async register({ email, password, name, role = 'CUSTOMER' }) {
      if (await users.findByEmail(email)) {
        throw errors.conflict('AUTH_EMAIL_TAKEN', 'An account with this email already exists');
      }
      const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
      return knex.transaction(async (trx) => {
        let user;
        try {
          user = await users.create(
            { id: randomUUID(), email, name, role, password_hash: passwordHash },
            trx,
          );
        } catch (err) {
          if (err.code === '23505')
            throw errors.conflict('AUTH_EMAIL_TAKEN', 'An account with this email already exists');
          throw err;
        }
        const { tokens } = await issueTokens(user, trx);
        logger.info({ userId: user.id, role }, 'User registered');
        return { user: toPublicUser(user), ...tokens };
      });
    },

    async login({ email, password }) {
      const user = await users.findByEmail(email);
      const valid = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
      if (!user || !valid)
        throw errors.unauthorized('AUTH_INVALID_CREDENTIALS', 'Email or password is incorrect');
      const { tokens } = await issueTokens(user);
      return { user: toPublicUser(user), ...tokens };
    },

    /**
     * Rotates a refresh token. Re-use of an already-rotated token is treated as theft:
     * every active token of that user is revoked (refresh token family invalidation).
     */
    async refresh({ refreshToken }) {
      const tokenHash = hashRefreshToken(refreshToken);
      const outcome = await knex.transaction(async (trx) => {
        const row = await refreshTokens.findByHashForUpdate(tokenHash, trx);
        if (!row) return { error: 'invalid' };
        if (row.revoked_at) {
          await refreshTokens.revokeAllForUser(row.user_id, trx);
          return { error: 'reused', userId: row.user_id };
        }
        if (new Date(row.expires_at) <= new Date()) return { error: 'expired' };
        const user = await trx('users').where({ id: row.user_id }).first();
        if (!user) return { error: 'invalid' };
        const { id, tokens } = await issueTokens(user, trx);
        await refreshTokens.markRotated(row.id, id, trx);
        return { user, tokens };
      });

      if (outcome.error === 'reused') {
        logger.warn({ userId: outcome.userId }, 'Refresh token reuse detected; all sessions revoked');
        throw errors.unauthorized(
          'AUTH_REFRESH_REUSED',
          'Refresh token was already used; please log in again',
        );
      }
      if (outcome.error === 'expired')
        throw errors.unauthorized('AUTH_REFRESH_EXPIRED', 'Refresh token expired');
      if (outcome.error) throw errors.unauthorized('AUTH_INVALID_REFRESH', 'Refresh token is invalid');
      return { user: toPublicUser(outcome.user), ...outcome.tokens };
    },

    async logout({ refreshToken }) {
      const row = await refreshTokens.findByHash(hashRefreshToken(refreshToken));
      if (row) await refreshTokens.revoke(row.id);
    },

    async me(userId) {
      const user = await users.findById(userId);
      if (!user) throw errors.notFound('USER_NOT_FOUND', 'User not found');
      return toPublicUser(user);
    },
  };
}
