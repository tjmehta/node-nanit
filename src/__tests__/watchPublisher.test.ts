import net from 'net'
import NodeMediaServer from 'node-media-server'
import NodeRtmpClient from 'node-media-server/src/node_rtmp_client.js'
import watchPublisher from '../utils/watchPublisher'

const STALL_MS = 500

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('watchPublisher', () => {
  it('reports a publish that keeps its socket open but stops sending media', async () => {
    const port = await freePort()
    const nms = new NodeMediaServer({
      logType: 0,
      rtmp: { port, chunk_size: 60000, gop_cache: true, ping: 30, ping_timeout: 60 },
    } as any)
    nms.run()

    const stalls: number[] = []
    let stopWatching = () => {}
    const published = new Promise<void>((resolve) => {
      nms.on('postPublish', (id: string) => {
        stopWatching = watchPublisher(id, STALL_MS, (session, stalledMs) => {
          stalls.push(stalledMs)
          session.reject()
        })
        resolve()
      })
    })

    const client = new NodeRtmpClient(`rtmp://127.0.0.1:${port}/live/test`)
    const closed = new Promise<void>((resolve) => client.on('close', resolve))
    client.startPush()
    await published

    // an inter frame of an AVC stream, ~2 KB
    const frame = Buffer.alloc(2048)
    frame[0] = 0x27
    frame[1] = 0x01
    try {
      // media flowing for 3x the timeout: no stall
      for (let t = 0; t < STALL_MS * 3; t += 100) {
        client.pushVideo(frame, t)
        await sleep(100)
      }
      expect(stalls).toEqual([])

      // media stops, socket stays open: stall within the timeout plus a poll
      await sleep(STALL_MS * 2)
      expect(stalls).toHaveLength(1)
      expect(stalls[0]).toBeGreaterThanOrEqual(STALL_MS)

      // the stalled publish was dropped, closing the publisher's connection
      await closed
    } finally {
      stopWatching()
      client.stop()
      nms.stop()
    }
  }, 15000)
})
