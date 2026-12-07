import validateBabyCameras from '../validateBabyCameras'

const camera = {
  uid: 'camera-1',
  connected: true,
  hardware: 'gen_2',
  speaker: true,
}

describe('validateBabyCameras', () => {
  it('uses each parent baby uid when cameras have no baby_uid', () => {
    const cameras = validateBabyCameras({
      babies: [
        { uid: 'baby-1', camera },
        { uid: 'baby-2', camera: { ...camera, uid: 'camera-2' } },
      ],
    })
    expect(cameras.map(({ uid, babyUid }) => ({ uid, babyUid }))).toEqual([
      { uid: 'camera-1', babyUid: 'baby-1' },
      { uid: 'camera-2', babyUid: 'baby-2' },
    ])
  })

  it('prefers the parent uid over a stale nested baby_uid', () => {
    expect(validateBabyCameras({
      babies: [{ uid: 'baby-1', camera: { ...camera, baby_uid: 'old-baby' } }],
    })[0].babyUid).toBe('baby-1')
  })

  it('supports legacy responses with only camera.baby_uid', () => {
    expect(validateBabyCameras({
      babies: [{ camera: { ...camera, baby_uid: 'baby-1' } }],
    })[0].babyUid).toBe('baby-1')
  })

  it.each([undefined, null, '', ' ', 123])('rejects invalid baby uid %s', (uid) => {
    expect(() => validateBabyCameras({ babies: [{ uid, camera }] }))
      .toThrow('invalid baby uid')
  })

  it('rejects null responses and cameras with a validation error', () => {
    expect(() => validateBabyCameras(null)).toThrow('invalid babies response')
    expect(() => validateBabyCameras({ babies: [{ uid: 'baby-1', camera: null }] }))
      .toThrow('invalid camera')
  })
})
