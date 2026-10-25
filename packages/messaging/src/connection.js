import { EventEmitter } from 'node:events';
import amqp from 'amqplib';

/**
 * Owns one AMQP connection and one *confirm* channel, reconnecting with exponential backoff.
 * Emits `connected` (with the channel) after every (re)connect so consumers can re-subscribe
 * and topology can be re-asserted.
 *
 * In serverless mode (`autoReconnect: false`) nothing runs in the background: the next
 * getChannel() call simply reconnects lazily.
 */
export class RabbitConnection extends EventEmitter {
  /**
   * @param {{ url: string, name: string, logger: import('pino').Logger, autoReconnect?: boolean, heartbeat?: number }} options
   */
  constructor({ url, name, logger, autoReconnect = true, heartbeat = 30 }) {
    super();
    this.url = url;
    this.name = name;
    this.logger = logger;
    this.autoReconnect = autoReconnect;
    this.heartbeat = heartbeat;
    /** @type {import('amqplib').ChannelModel | null} */
    this.connection = null;
    /** @type {import('amqplib').ConfirmChannel | null} */
    this.channel = null;
    this.connecting = null;
    this.closing = false;
    this.attempt = 0;
    this.reconnectTimer = null;
  }

  isConnected() {
    return Boolean(this.channel);
  }

  /** @returns {Promise<import('amqplib').ConfirmChannel>} */
  async getChannel() {
    if (this.channel) return this.channel;
    await this.connect();
    if (!this.channel) throw new Error('RabbitMQ channel unavailable');
    return this.channel;
  }

  async connect() {
    if (this.channel) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const connection = await amqp.connect(this.url, {
        heartbeat: this.heartbeat,
        clientProperties: { connection_name: this.name },
      });
      connection.on('error', (err) => this.logger.warn({ err }, 'RabbitMQ connection error'));
      connection.on('close', () => this.#handleClose('connection'));

      const channel = await connection.createConfirmChannel();
      channel.on('error', (err) => this.logger.warn({ err }, 'RabbitMQ channel error'));
      channel.on('close', () => {
        if (this.channel === channel) this.channel = null;
        if (!this.closing && this.connection === connection) {
          // Channel died but connection is alive (e.g. PRECONDITION_FAILED). Drop both and reconnect cleanly.
          connection.close().catch(() => {});
        }
      });

      this.connection = connection;
      this.channel = channel;
      this.attempt = 0;
      this.logger.info({ name: this.name }, 'RabbitMQ connected');
      this.emit('connected', channel);
    })()
      .catch((err) => {
        this.logger.error({ err: { message: err.message } }, 'RabbitMQ connect failed');
        this.#scheduleReconnect();
        throw err;
      })
      .finally(() => {
        this.connecting = null;
      });
    return this.connecting;
  }

  #handleClose(source) {
    this.channel = null;
    this.connection = null;
    if (this.closing) return;
    this.logger.warn({ source }, 'RabbitMQ connection closed');
    this.emit('disconnected');
    this.#scheduleReconnect();
  }

  #scheduleReconnect() {
    if (!this.autoReconnect || this.closing || this.reconnectTimer) return;
    const delay = Math.min(30000, 500 * 2 ** this.attempt);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch(() => {});
    }, delay);
    this.reconnectTimer.unref?.();
  }

  async close() {
    this.closing = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      await this.channel?.close();
    } catch {
      /* already closed */
    }
    try {
      await this.connection?.close();
    } catch {
      /* already closed */
    }
    this.channel = null;
    this.connection = null;
  }
}
