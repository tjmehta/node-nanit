import { jest } from '@jest/globals'

process.env.RTMP_HOST = '127.0.0.1'

const { CameraStreamManager } = await import('../CameraStreamManager')

function setup() {
  const nanit = {
    startStreaming: jest.fn(async () => {}),
    stopStreaming: jest.fn(async () => {}),
  }
  const manager = new CameraStreamManager(
    { get: () => nanit } as any,
    'camera-1',
  )
  return { manager, nanit }
}

describe('CameraStreamManager', () => {
  let now: number

  beforeEach(() => {
    now = 1_000_000
    jest.spyOn(Date, 'now').mockImplementation(() => now)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('waits for the camera to publish after a start request', async () => {
    const { manager, nanit } = setup()

    await manager.startStream()
    now += 10_000
    await manager.startStream()

    expect(nanit.startStreaming).toHaveBeenCalledTimes(1)
  })

  it('re-requests a start the camera never published', async () => {
    const { manager, nanit } = setup()

    await manager.startStream()
    now += 31_000
    await manager.startStream()

    expect(nanit.startStreaming).toHaveBeenCalledTimes(2)
  })

  it('keeps a stream that published before the start response', async () => {
    const { manager, nanit } = setup()
    nanit.startStreaming.mockImplementation(async () => {
      manager.streamPublishing()
    })

    await manager.startStream()
    now += 31_000
    await manager.startStream()

    expect(nanit.startStreaming).toHaveBeenCalledTimes(1)
  })

  it('drops a stalled publish and starts again for its viewers', async () => {
    const { manager, nanit } = setup()
    await manager.addSubscriber('viewer-1')
    manager.streamPublishing()

    const drop = jest.fn(() => manager.streamDonePublishing())
    await manager.restartStalledStream(drop)

    expect(drop).toHaveBeenCalledTimes(1)
    expect(nanit.startStreaming).toHaveBeenCalledTimes(2)
    expect(nanit.stopStreaming).not.toHaveBeenCalled()
  })

  it('drops a stalled publish nobody watches without starting it', async () => {
    const { manager, nanit } = setup()
    manager.streamPublishing()

    const drop = jest.fn(() => manager.streamDonePublishing())
    await manager.restartStalledStream(drop)

    expect(drop).toHaveBeenCalledTimes(1)
    expect(nanit.startStreaming).not.toHaveBeenCalled()
  })
})
