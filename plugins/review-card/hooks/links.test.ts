import { describe, expect, test } from 'claude-code/testing'

import { linkParts } from './links'

const link = (href: string, label = href) => ({ href, label })

describe('linkParts', () => {
  test('a line with no link stays one string', () => {
    expect(linkParts('nothing here, www.x.com or ftp://x')).toEqual(['nothing here, www.x.com or ftp://x'])
    expect(linkParts('a bare http:// is not a link')).toEqual(['a bare http:// is not a link'])
  })

  test('one URL keeps the text around it', () => {
    expect(linkParts('see https://a.example/x now')).toEqual(['see ', link('https://a.example/x'), ' now'])
  })

  test('several in a line', () => {
    expect(linkParts('https://a.example and http://b.example')).toEqual([
      link('https://a.example'), ' and ', link('http://b.example'),
    ])
  })

  test('trailing punctuation is not part of the URL', () => {
    expect(linkParts('open https://a.example/x.')).toEqual(['open ', link('https://a.example/x'), '.'])
    expect(linkParts('https://a.example?!, ok')).toEqual([link('https://a.example'), '?!, ok'])
  })

  test('markdown and typographic marks around a bare URL stay outside it', () => {
    expect(linkParts('**https://a.example/x**')).toEqual(['**', link('https://a.example/x'), '**'])
    expect(linkParts('_https://a.example/a_b_ |https://b.example| https://c.example…')).toEqual([
      '_', link('https://a.example/a_b'), '_ |', link('https://b.example'), '| ', link('https://c.example'), '…',
    ])
    expect(linkParts('~~https://a.example~~ “https://b.example”')).toEqual([
      '~~', link('https://a.example'), '~~ “', link('https://b.example'), '”',
    ])
  })

  test('a URL in parentheses or brackets drops the closer', () => {
    expect(linkParts('(https://a.example/x)')).toEqual(['(', link('https://a.example/x'), ')'])
    expect(linkParts('[at https://a.example].')).toEqual(['[at ', link('https://a.example'), '].'])
  })

  test('balanced parentheses stay', () => {
    expect(linkParts('(https://en.example/A_(b)).')).toEqual(['(', link('https://en.example/A_(b)'), ').'])
  })

  test('a markdown link draws as its label', () => {
    expect(linkParts('read [the docs](https://a.example/d_(1)).')).toEqual([
      'read ', link('https://a.example/d_(1)', 'the docs'), '.',
    ])
  })

  test('an http markdown link keeps its URL visible, since desktop may draw it as plain text', () => {
    expect(linkParts('[dev](http://localhost:3000)')).toEqual([
      { href: 'http://localhost:3000', label: 'dev (http://localhost:3000)' },
    ])
  })

  test('broken or non-http markdown stays text', () => {
    expect(linkParts('[file](docs/a.md) [x] (y)')).toEqual(['[file](docs/a.md) [x] (y)'])
    expect(linkParts('[open](https://a.example')).toEqual(['[open](', link('https://a.example')])
  })

  test('a port and query survive', () => {
    expect(linkParts('http://localhost:3000/x?a=b')).toEqual([link('http://localhost:3000/x?a=b')])
  })
})
