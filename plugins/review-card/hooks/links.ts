// Splits a card body line into plain text and links: bare http(s) URLs and markdown `[label](url)`.

export type LinkPart = string | { href: string; label: string }

// A markdown link (its URL may hold one level of parentheses), else a bare URL.
const LINK = /\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)|https?:\/\/[^\s<>"`]+/g

const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' }
const count = (s: string, ch: string) => s.split(ch).length - 1

// Sentence punctuation plus the markdown and typographic marks that wrap a URL.
const TRAILING = ".,;:!?'*_~|…–—“”‘’«»"

// Drop those trailing marks and closing brackets the URL never opened.
function trimUrl(url: string): string {
  let out = url
  while (out) {
    const end = out.at(-1)!
    const open = PAIRS[end]
    if (!TRAILING.includes(end) && !(open && count(out, end) > count(out, open))) break
    out = out.slice(0, -1)
  }
  return out
}

export function linkParts(line: string): LinkPart[] {
  const parts: LinkPart[] = []
  let done = 0
  for (const m of line.matchAll(LINK)) {
    const [found, label, target] = m
    const href = target ?? trimUrl(found)
    // A scheme with no host is not a link.
    if (!/^https?:\/\/[^/?#]/.test(href)) continue
    if (m.index > done) parts.push(line.slice(done, m.index))
    // Desktop may draw a non-https link as plain text, so its label keeps the URL visible.
    const text = label && href.startsWith('http:') ? `${label} (${href})` : label
    parts.push({ href, label: text ?? href })
    done = m.index + (target ? found.length : href.length)
  }
  if (done < line.length || parts.length === 0) parts.push(line.slice(done))
  return parts
}
