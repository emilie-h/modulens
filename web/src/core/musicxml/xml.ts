/** Small DOM helpers. xmldom is used so the same code runs in tests, pages and workers. */
import { DOMParser, XMLSerializer, type Document, type Element } from '@xmldom/xmldom'

export type { Document, Element }

export class ScoreError extends Error {}

export function parseXml(text: string): Document {
  // Entity declarations enable "billion laughs" attacks and no score needs them.
  if (/<!ENTITY/i.test(text)) {
    throw new ScoreError('This file declares XML entities, which are not allowed.')
  }
  try {
    const doc = new DOMParser({
      onError: (level, message) => {
        if (level !== 'warning') throw new Error(message)
      },
    }).parseFromString(text.replace(/^﻿/, ''), 'text/xml')
    if (!doc.documentElement) throw new Error('empty document')
    return doc
  } catch {
    throw new ScoreError('This file is not valid XML. It may be damaged.')
  }
}

export function serializeXml(doc: Document): string {
  return new XMLSerializer().serializeToString(doc)
}

export function children(parent: Element, name?: string): Element[] {
  const out: Element[] = []
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && (!name || (node as Element).tagName === name)) {
      out.push(node as Element)
    }
  }
  return out
}

export function child(parent: Element, name: string): Element | undefined {
  return children(parent, name)[0]
}

export function childText(parent: Element, name: string): string | undefined {
  return child(parent, name)?.textContent?.trim()
}

export function descendants(parent: Element | Document, name: string): Element[] {
  return Array.from(parent.getElementsByTagName(name))
}

/** Set a child's text, creating it before the first of `before` when missing. */
export function setChildText(
  parent: Element,
  name: string,
  value: string,
  before: string[] = [],
): Element {
  let element = child(parent, name)
  if (!element) {
    element = parent.ownerDocument!.createElement(name)
    insertBefore(parent, element, before)
  }
  element.textContent = value
  return element
}

export function insertBefore(parent: Element, element: Element, before: string[]): void {
  const next = children(parent).find((c) => before.includes(c.tagName))
  if (next) parent.insertBefore(element, next)
  else parent.appendChild(element)
}

export function remove(element: Element): void {
  element.parentNode?.removeChild(element)
}
