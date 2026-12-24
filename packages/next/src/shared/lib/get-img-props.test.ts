import { getImgProps } from './get-img-props'
import { imageConfigDefault } from './image-config'
import defaultLoader from './image-loader'

// The widths of the srcSet drawn for a 100x200 image with the `sizes` prop
const readSrcSetWidths = (sizes: string | undefined) => {
  const { props } = getImgProps(
    { alt: '', src: '/test.png', width: 100, height: 200, sizes },
    {
      defaultLoader,
      imgConf: imageConfigDefault,
      showAltText: false,
      blurComplete: false,
    }
  )
  return props.srcSet?.split(', ').map((candidate) => candidate.split(' ')[1])
}

// Every configured width from the first one given
const readConfiguredWidthsFrom = (first: number) => {
  const allSizes = [
    ...imageConfigDefault.imageSizes,
    ...imageConfigDefault.deviceSizes,
  ].sort((a, b) => a - b)
  return allSizes.filter((width) => width >= first).map((width) => `${width}w`)
}

describe('getImgProps() widths', () => {
  it('lists the widths that cover a pixel size from 1x to 2x', () => {
    expect(readSrcSetWidths('48px')).toEqual(['48w', '64w', '96w'])
    expect(readSrcSetWidths('256px')).toEqual(['256w', '384w', '640w'])
    expect(readSrcSetWidths('.5px')).toEqual(['16w'])
  })

  it('lists the widest width for a size wider than all of them', () => {
    expect(readSrcSetWidths('3000px')).toEqual(['3840w'])
    expect(readSrcSetWidths('5000px')).toEqual(['3840w'])
  })

  it('covers the size of every media condition', () => {
    expect(readSrcSetWidths('(max-width: 1024px) 768px, 1024px')).toEqual([
      '828w',
      '1080w',
      '1200w',
      '1920w',
      '2048w',
    ])
    expect(
      readSrcSetWidths(
        '(min-width: 1024px) 96px, (min-width: 768px) 64px, 36px'
      )
    ).toEqual(['48w', '64w', '96w', '128w', '256w'])
  })

  it.each([
    '(min-width: 768px) 64px, 36px',
    '(min-width:768px)64px,36px',
    '\n  (min-width: 768px) 64px,\n  36px\n',
    '(768px <= width < 1024px) 64px, 36px',
    '(min-width: 48em) and (hover: hover) 64px, 36px',
    '(orientation: portrait) 36px, 64px',
    'not (min-width: 768px) 36px, 64px',
  ])('needs no media condition to be read: %j', (sizes) => {
    expect(readSrcSetWidths(sizes)).toEqual(['48w', '64w', '96w', '128w'])
  })

  it('ends at the pixels a last min() starts with', () => {
    expect(readSrcSetWidths('min(85.5px, calc((100vw - 48px) / 4))')).toEqual([
      '16w',
      '32w',
      '48w',
      '64w',
      '96w',
      '128w',
      '256w',
    ])
    expect(
      readSrcSetWidths('(min-width: 768px) 102px, min(85.5px, 25vw)')
    ).toEqual(['256w'])
  })

  it.each([
    'calc(100vw - 32px)',
    'max(48px, 96px)',
    'clamp(48px, 10dvw, 96px)',
    '100vh',
    '3em',
    '50%',
    'auto',
    // no source size without a condition: 100vw on the other viewports
    '(min-width: 1024px) 500px',
    '(min-width: 768px) min(300px, 50dvw), 100px',
    // no length in CSS: browsers skip them
    '-50px',
    '754.px',
    '48',
  ])('keeps every width for a size without a pixel limit: %j', (sizes) => {
    expect(readSrcSetWidths(sizes)).toEqual(readConfiguredWidthsFrom(0))
  })

  it('keeps the widths from the smallest viewport share', () => {
    expect(readSrcSetWidths('25vw')).toEqual(readConfiguredWidthsFrom(256))
    expect(readSrcSetWidths('(max-width: 767px) 100vw, 50vw')).toEqual(
      readConfiguredWidthsFrom(384)
    )
    expect(readSrcSetWidths('(max-width: 767px) 100vw, 384px')).toEqual(
      readConfiguredWidthsFrom(640)
    )
  })

  it('keeps the density descriptors without sizes', () => {
    const { props } = getImgProps(
      { alt: '', src: '/test.png', width: 100, height: 200 },
      {
        defaultLoader,
        imgConf: imageConfigDefault,
        showAltText: false,
        blurComplete: false,
      }
    )
    expect(props.srcSet).toBe(
      '/_next/image?url=%2Ftest.png&w=128&q=75 1x, /_next/image?url=%2Ftest.png&w=256&q=75 2x'
    )
  })
})
