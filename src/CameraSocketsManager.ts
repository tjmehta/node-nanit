import { WebSocket, ClientOptions as WebsocketClientOptions } from 'ws'
import onceFirstEvent from './utils/onFirstEvent'
import BaseError from 'baseerr'
import memoizeConcurrent from 'memoize-concurrent'
import { StatusCodeError as SimpleApiClientStatusCodeError } from 'simple-api-client'
import { client as proto } from './proto/nanit'

export const StatusCodeError = SimpleApiClientStatusCodeError

type WebSocketOpts = WebsocketClientOptions

type CameraSocketsManagerOpts = {
  handshakeTimeout: NonNullable<WebSocketOpts['handshakeTimeout']>
  headers?: WebSocketOpts['headers']
  // Nanit's app and indiefan/home_assistant_nanit send a protobuf KEEPALIVE
  // every 20 s on the one socket they hold per camera.
  keepaliveInterval?: number
}

const DEFAULT_KEEPALIVE_INTERVAL = 1000 * 20
// the close frame goes out at once; this only bounds the wait for the ack
const CLOSE_ACK_TIMEOUT = 1000 * 3
const KEEPALIVE_MESSAGE = proto.Message.encode(
  proto.Message.create({ type: proto.Message.Type.KEEPALIVE }),
).finish()

class CameraSocketsManagerError extends BaseError {}

export class CameraSocketsManager {
  private websockets: Map<string, WebSocket> = new Map()
  private keepalives: Map<WebSocket, NodeJS.Timeout> = new Map()
  private opts: CameraSocketsManagerOpts

  constructor(opts: CameraSocketsManagerOpts) {
    this.opts = opts
  }

  static getSocketUrl(cameraUID: string): string {
    return `wss://api.nanit.com/focus/cameras/${cameraUID}/user_connect`
  }

  getCameraSocket = memoizeConcurrent(
    async (
      cameraUID: string,
      opts?: {
        headers: NonNullable<CameraSocketsManagerOpts['headers']>
      },
    ): Promise<WebSocket> => {
      if (opts != null) {
        this.opts = {
          ...this.opts,
          headers: opts.headers,
        }
      }

      // Reuse the camera's socket. Each user_connect socket counts against the
      // camera's "Mobile App connections" limit, so never open a second one.
      const existing = this.websockets.get(cameraUID)
      if (existing != null) {
        if (existing.readyState === WebSocket.OPEN) return existing
        this.forget(cameraUID, existing)
        existing.terminate()
      }

      // ws does not exist or closed, create a new one
      const ws = await new Promise<WebSocket>((resolve, reject) => {
        const socket = new WebSocket(
          CameraSocketsManager.getSocketUrl(cameraUID),
          {
            handshakeTimeout: this.opts.handshakeTimeout,
            headers: this.opts.headers,
            followRedirects: true,
            maxRedirects: 3,
          },
        )
        // listen to connect or fail
        const removeListeners = onceFirstEvent(socket, {
          error: (err: unknown) => {
            cleanup()
            // @ts-ignore
            if (/Unexpected server response: 401/.test(err.message)) {
              const statusErr = StatusCodeError.wrap(
                err as Error,
                'unexpected status',
                {
                  expectedStatus: 200,
                  status: 401,
                  headers: this.opts.headers ?? {},
                  path: CameraSocketsManager.getSocketUrl(cameraUID),
                },
              )

              reject(statusErr)
              return
            }

            reject(
              CameraSocketsManagerError.wrap(
                err as Error,
                'socket open: error',
              ),
            )
          },
          close: () => {
            cleanup()
            reject(new CameraSocketsManagerError('socket open: closed'))
          },
          open: () => {
            // SUCCESS!
            cleanup()
            resolve(socket)
          },
        })
        // ws emits 'error' with no listener as an uncaught exception, which
        // would crash the process if the socket errors after it opens.
        socket.on('error', (err) => {
          console.warn('[CameraSocketsManager] socket error', {
            cameraUID,
            err,
          })
        })
        // redundant timeout, twice as long, just in case
        const timeoutId = setTimeout(() => {
          cleanup()
          // don't leave a socket that might still open behind
          socket.terminate()
          reject(new CameraSocketsManagerError('socket open: timeout'))
        }, this.opts.handshakeTimeout * 1.5)

        function cleanup() {
          removeListeners()
          clearTimeout(timeoutId)
        }
      })

      this.keep(cameraUID, ws)
      return ws
    },
  )

  private keep(cameraUID: string, ws: WebSocket) {
    this.websockets.set(cameraUID, ws)
    let alive = true
    ws.on('pong', () => {
      alive = true
    })
    const interval = setInterval(() => {
      if (!alive) {
        // no pong since the last tick: the connection is dead, drop it so the
        // next request opens a fresh one
        console.warn('[CameraSocketsManager] socket unresponsive', {
          cameraUID,
        })
        ws.terminate()
        return
      }
      alive = false
      ws.ping()
      ws.send(KEEPALIVE_MESSAGE)
    }, this.opts.keepaliveInterval ?? DEFAULT_KEEPALIVE_INTERVAL)
    this.keepalives.set(ws, interval)
    ws.once('close', (code: number, reason: Buffer) => {
      console.warn('[CameraSocketsManager] socket closed', {
        cameraUID,
        code,
        reason: reason.toString(),
      })
      this.forget(cameraUID, ws)
    })
  }

  private forget(cameraUID: string, ws: WebSocket) {
    clearInterval(this.keepalives.get(ws))
    this.keepalives.delete(ws)
    if (this.websockets.get(cameraUID) === ws) this.websockets.delete(cameraUID)
  }

  async closeAll() {
    await Promise.all(
      [...this.websockets.keys()].map((cameraUID) =>
        this.closeCameraSocket(cameraUID).catch((err) => {
          console.warn('[CameraSocketsManager] closeAll: error', {
            cameraUID,
            err,
          })
        }),
      ),
    )
  }

  async closeCameraSocket(cameraUID: string) {
    const ws = this.websockets.get(cameraUID)

    if (!ws) return

    this.forget(cameraUID, ws)
    if (ws.readyState === WebSocket.CLOSED) return

    await new Promise<void>((resolve) => {
      // wait for the server to acknowledge the close; terminate if it doesn't
      const timeoutId = setTimeout(() => {
        ws.terminate()
        resolve()
      }, CLOSE_ACK_TIMEOUT)
      ws.once('close', () => {
        clearTimeout(timeoutId)
        resolve()
      })
      if (ws.readyState === WebSocket.OPEN) ws.close(1000)
    })
  }
}
