import { configSchema } from './config-schema'
import { defaultConfig } from './config-shared'

describe('experimental.cacheControlNoTransform', () => {
  it('is off by default', () => {
    expect(defaultConfig.experimental?.cacheControlNoTransform).toBe(false)
  })

  it.each([
    [true, true],
    [false, true],
    [undefined, true],
    ['no-transform', false],
  ])('%j is a valid value: %j', (cacheControlNoTransform, valid) => {
    const { success } = configSchema.safeParse({
      experimental: { cacheControlNoTransform },
    })
    expect(success).toBe(valid)
  })
})
