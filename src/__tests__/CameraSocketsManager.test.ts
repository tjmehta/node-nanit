import { WebSocketServer, WebSocket } from 'ws'
import { AddressInfo } from 'net'
import { CameraSocketsManager } from '../CameraSocketsManager'
import { client as proto } from '../proto/nanit'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('CameraSocketsManager', () => {
  let wss: WebSocketServer
  let connections: WebSocket[]
  let received: Buffer[]
  const originalGetSocketUrl = CameraSocketsManager.getSocketUrl

  beforeEach(async () => {
    connections = []
    received = []
    wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise((r) => wss.once('listening', r))
    const { port } = wss.address() as AddressInfo
    wss.on('connection', (ws) => {
      connections.push(ws)
      ws.on('message', (data) => received.push(data as Buffer))
    })
    CameraSocketsManager.getSocketUrl = () => `ws://127.0.0.1:${port}`
  })

  afterEach(async () => {
    CameraSocketsManager.getSocketUrl = originalGetSocketUrl
    connections.forEach((ws) => ws.terminate())
    await new Promise((r) => wss.close(r))
  })

  it('reuses one socket per camera, keeps it alive, and closes it cleanly', async () => {
    const manager = new CameraSocketsManager({
      handshakeTimeout: 1000,
      keepaliveInterval: 50,
    })

    const [a, b] = await Promise.all([
      manager.getCameraSocket('cam'),
      manager.getCameraSocket('cam'),
    ])
    const c = await manager.getCameraSocket('cam')
    expect(b).toBe(a)
    expect(c).toBe(a)
    expect(connections).toHaveLength(1)

    await sleep(180)
    expect(received.length).toBeGreaterThanOrEqual(2)
    received.forEach((data) => {
      expect(proto.Message.decode(new Uint8Array(data)).type).toBe(
        proto.Message.Type.KEEPALIVE,
      )
    })

    const closed = new Promise<number>((r) =>
      connections[0].once('close', (code) => r(code)),
    )
    await manager.closeAll()
    expect(await closed).toBe(1000)
    expect(a.readyState).toBe(WebSocket.CLOSED)
  })

  it('opens a new socket after the server closes the old one', async () => {
    const manager = new CameraSocketsManager({
      handshakeTimeout: 1000,
      keepaliveInterval: 50,
    })

    const first = await manager.getCameraSocket('cam')
    await new Promise((r) => {
      first.once('close', r)
      connections[0].close(1001)
    })
    const second = await manager.getCameraSocket('cam')
    expect(second).not.toBe(first)
    expect(connections).toHaveLength(2)
    await manager.closeAll()
  })

  it('drops a socket that stops answering pings', async () => {
    const manager = new CameraSocketsManager({
      handshakeTimeout: 1000,
      keepaliveInterval: 50,
    })

    // a half-open connection: the server never answers pings
    const { port } = wss.address() as AddressInfo
    connections.forEach((ws) => ws.terminate())
    await new Promise((r) => wss.close(r))
    wss = new WebSocketServer({ port, host: '127.0.0.1', autoPong: false })
    await new Promise((r) => wss.once('listening', r))
    wss.on('connection', (ws) => connections.push(ws))

    const ws = await manager.getCameraSocket('cam')
    await new Promise((r) => ws.once('close', r))
    const next = await manager.getCameraSocket('cam')
    expect(next).not.toBe(ws)
    await manager.closeAll()
  })
})
