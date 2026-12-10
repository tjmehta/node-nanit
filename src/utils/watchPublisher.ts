import context from 'node-media-server/src/node_core_ctx.js'

// A camera can keep its RTMP publish open, answering pings, while sending no
// media; on 2026-12-10 one did for 23 min and every viewer died in seconds.
// Like nginx-rtmp `drop_idle_publisher` and SRS `publish.normal_timeout`, a
// publish with no media for `timeoutMs` is reported as stalled. Received bytes
// stand in for media: pings add a few bytes, live video ~100 KB/s.
const MIN_BYTES = 1024

// Polls the publisher session `id` until it ends or stalls; on a stall, calls
// onStall with the session once and stops polling.
export default function watchPublisher(
  id: string,
  timeoutMs: number,
  onStall: (session: { reject(): void }, stalledMs: number) => void,
) {
  let lastBytes = -1
  let lastProgressAt = Date.now()
  const interval: NodeJS.Timeout = setInterval(() => {
    const session = context.sessions.get(id)
    if (!session?.isPublishing || !session.socket) return clearInterval(interval)
    const bytes = session.socket.bytesRead
    if (bytes - lastBytes >= MIN_BYTES) {
      lastBytes = bytes
      lastProgressAt = Date.now()
      return
    }
    const stalledMs = Date.now() - lastProgressAt
    if (stalledMs < timeoutMs) return
    clearInterval(interval)
    onStall(session, stalledMs)
  }, Math.min(1000, timeoutMs / 2))
  return () => clearInterval(interval)
}
