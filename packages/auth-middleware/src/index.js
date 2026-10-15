import jwt from 'jsonwebtoken';
import { errors, setContextValue } from '@shipstream/common';

export const ROLES = Object.freeze({ ADMIN: 'ADMIN', MERCHANT: 'MERCHANT', CUSTOMER: 'CUSTOMER' });
const ISSUER = 'shipstream-auth';

/**
 * @typedef {{ id: string, email: string, role: 'ADMIN'|'MERCHANT'|'CUSTOMER', name?: string }} AuthUser
 */

/**
 * @param {AuthUser} user
 * @param {{ secret: string, expiresIn?: string | number }} options
 */
export function signAccessToken(user, { secret, expiresIn = '15m' }) {
  return jwt.sign({ email: user.email, role: user.role, name: user.name }, secret, {
    algorithm: 'HS256',
    subject: user.id,
    issuer: ISSUER,
    expiresIn,
  });
}

/** @returns {AuthUser} */
export function verifyAccessToken(token, { secret }) {
  const claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: ISSUER });
  return { id: claims.sub, email: claims.email, role: claims.role, name: claims.name };
}

/**
 * Verifies `Authorization: Bearer <jwt>` and sets req.user.
 * @param {{ secret: string, optional?: boolean }} options
 */
export function authenticate({ secret, optional = false }) {
  return (req, _res, next) => {
    const header = req.get('authorization');
    if (!header) {
      if (optional) return next();
      return next(errors.unauthorized('AUTH_MISSING_TOKEN', 'Missing bearer token'));
    }
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return next(
        errors.unauthorized('AUTH_MALFORMED_HEADER', 'Authorization header must be "Bearer <token>"'),
      );
    }
    try {
      req.user = verifyAccessToken(token, { secret });
      setContextValue('userId', req.user.id);
      next();
    } catch (err) {
      const expired = err?.name === 'TokenExpiredError';
      next(
        errors.unauthorized(
          expired ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_INVALID_TOKEN',
          expired ? 'Access token expired' : 'Access token is invalid',
        ),
      );
    }
  };
}

/** @param {...('ADMIN'|'MERCHANT'|'CUSTOMER')} roles */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(errors.unauthorized('AUTH_MISSING_TOKEN', 'Authentication required'));
    if (!roles.includes(req.user.role)) {
      return next(errors.forbidden('AUTH_FORBIDDEN', `Requires role: ${roles.join(' or ')}`));
    }
    next();
  };
}
