import { parse } from 'next/dist/compiled/node-html-parser'
import { generateHtmlETag, readFlightSortedParts } from './html-etag'

const flight = (chunk: string) =>
  `<script>self.__next_f.push([1,"${chunk}"])</script>`

const toPage = (chunkList: string[]) =>
  '<!DOCTYPE html><html><head><script src="/_next/static/chunks/main.js" async=""></script>' +
  '</head><body><div>content</div>' +
  '<script>(self.__next_f=self.__next_f||[]).push([0]);self.__next_f.push([2,null])</script>' +
  chunkList.map(flight).join('') +
  '<script src="/_next/static/chunks/app.js?__next_f" async=""></script>' +
  '<script>window.other=1</script></body></html>'

// The flight scripts as the document parser finds them: what the ETag sorted before
const readParsedFlightScripts = (html: string) =>
  parse(html)
    .querySelectorAll('script')
    .filter(
      (node) => !node.hasAttribute('src') && node.innerHTML.includes('__next_f')
    )
    .map((node) => node.outerHTML)

describe('generateHtmlETag', () => {
  it('is the same whatever the order of the flight chunks', () => {
    const first = toPage(['1:I[123]', '2:"$Sreact.suspense"', '0:["$","div"]'])
    const second = toPage(['0:["$","div"]', '1:I[123]', '2:"$Sreact.suspense"'])

    expect(first).not.toBe(second)
    expect(generateHtmlETag(first)).toBe(generateHtmlETag(second))
  })

  it('tells content apart', () => {
    const first = toPage(['1:I[123]', '0:["$","div"]'])
    const second = toPage(['1:I[124]', '0:["$","div"]'])

    expect(generateHtmlETag(first)).not.toBe(generateHtmlETag(second))
  })

  it('is a strong ETag', () => {
    expect(generateHtmlETag(toPage(['0:1']))).toMatch(/^"[A-Za-z0-9_-]+"$/)
  })
})

describe('readFlightSortedParts', () => {
  it('moves the scripts the document parser finds to the end, sorted, and keeps every other byte', () => {
    const html = toPage(['1:I[123]', '0:["$","div"]'])
    const sorted = readFlightSortedParts(html).join('')
    const parsedList = readParsedFlightScripts(html).sort()

    expect(sorted.length).toBe(html.length)
    expect(sorted.endsWith(parsedList.join(''))).toBe(true)
    // the scripts with a src, and the ones without __next_f, stay where they were
    expect(sorted).toContain(
      '<script src="/_next/static/chunks/app.js?__next_f" async=""></script><script>window.other=1</script></body></html>'
    )
  })

  it('is the document alone when it has no flight scripts', () => {
    const html =
      '<html><body><script src="/a.js"></script><p>x</p></body></html>'

    expect(readFlightSortedParts(html)).toEqual([html])
  })

  it('keeps a script that never closes where it is', () => {
    const html = `<html><body>${flight('0:1')}<script>self.__next_f.push(`

    expect(readFlightSortedParts(html).join('')).toBe(
      `<html><body><script>self.__next_f.push(${flight('0:1')}`
    )
  })
})
