/**
 * Application error carrying an HTTP status and a stable machine-readable code.
 * Rendered by the error handler as `{ error: { code, message, details, correlationId } }`.
 */
export class AppError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const make = (status) => (code, message, details) => new AppError(status, code, message, details);

export const errors = {
  badRequest: make(400),
  unauthorized: make(401),
  forbidden: make(403),
  notFound: make(404),
  conflict: make(409),
  unprocessable: make(422),
  tooManyRequests: make(429),
  internal: make(500),
  unavailable: make(503),
};
