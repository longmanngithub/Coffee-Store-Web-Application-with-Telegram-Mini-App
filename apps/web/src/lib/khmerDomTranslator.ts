import { translateTextToKhmer } from '@coffee/shared';

const SKIP_TEXT_PARENT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'CODE',
  'PRE',
  'KBD',
  'SAMP',
  'TEXTAREA',
  'TITLE'
]);

const TRANSLATED_ATTRIBUTES = ['placeholder', 'title', 'aria-label'] as const;

const originalTextByNode = new WeakMap<Text, string>();
const translatedTextByNode = new WeakMap<Text, string>();
const originalAttrsByElement = new WeakMap<Element, Map<string, string>>();
const translatedAttrsByElement = new WeakMap<Element, Map<string, string>>();

let activeObserver: MutationObserver | null = null;
let isApplying = false;
let originalDocumentTitle: string | null = null;

function isInsideSkippedElement(node: Node | null): boolean {
  let current: Node | null = node;
  while (current) {
    if (current.nodeType === 1) {
      const el = current as Element;
      const tag = el.tagName;
      if (SKIP_TEXT_PARENT_TAGS.has(tag)) return true;
      if (el.getAttribute('data-no-translate') === 'true') return true;
      if (el.getAttribute('translate') === 'no') return true;
    }
    current = current.parentNode;
  }
  return false;
}

function isInsideNoTranslateElement(el: Element): boolean {
  return Boolean(el.closest('[data-no-translate="true"], [translate="no"]'));
}

function translateTextNode(node: Text): void {
  if (isInsideSkippedElement(node.parentNode)) return;
  const currentVal = node.nodeValue;
  if (!currentVal || !/[A-Za-z]{2,}/.test(currentVal)) return;

  // Ignore if this node already holds our translated value
  if (translatedTextByNode.get(node) === currentVal) return;

  const translated = translateTextToKhmer(currentVal);
  if (translated !== currentVal) {
    originalTextByNode.set(node, currentVal);
    translatedTextByNode.set(node, translated);
    node.nodeValue = translated;
  }
}

function translateElementAttributes(el: Element): void {
  if (SKIP_TEXT_PARENT_TAGS.has(el.tagName) || isInsideNoTranslateElement(el)) return;
  for (const attr of TRANSLATED_ATTRIBUTES) {
    const val = el.getAttribute(attr);
    if (!val || !/[A-Za-z]{2,}/.test(val)) continue;

    let transMap = translatedAttrsByElement.get(el);
    if (transMap?.get(attr) === val) continue;

    const translated = translateTextToKhmer(val);
    if (translated !== val) {
      let origMap = originalAttrsByElement.get(el);
      if (!origMap) {
        origMap = new Map<string, string>();
        originalAttrsByElement.set(el, origMap);
      }
      if (!transMap) {
        transMap = new Map<string, string>();
        translatedAttrsByElement.set(el, transMap);
      }
      origMap.set(attr, val);
      transMap.set(attr, translated);
      el.setAttribute(attr, translated);
    }
  }
}

function translateSubtree(root: Node): void {
  if (root.nodeType === 3) {
    translateTextNode(root as Text);
    return;
  }
  if (root.nodeType !== 1 && root.nodeType !== 11) return;

  if (root.nodeType === 1) {
    translateElementAttributes(root as Element);
  }

  const doc = root.ownerDocument ?? document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeType === 3) {
      translateTextNode(node as Text);
    } else if (node.nodeType === 1) {
      translateElementAttributes(node as Element);
    }
    node = walker.nextNode();
  }
}

function restoreSubtree(root: Node): void {
  const doc = root.ownerDocument ?? document;
  if (root.nodeType === 1) {
    restoreElementAttributes(root as Element);
  }
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeType === 3) {
      const textNode = node as Text;
      const orig = originalTextByNode.get(textNode);
      const trans = translatedTextByNode.get(textNode);
      if (orig !== undefined && textNode.nodeValue === trans) {
        textNode.nodeValue = orig;
      }
      translatedTextByNode.delete(textNode);
      originalTextByNode.delete(textNode);
    } else if (node.nodeType === 1) {
      restoreElementAttributes(node as Element);
    }
    node = walker.nextNode();
  }
}

function restoreElementAttributes(el: Element): void {
  const origMap = originalAttrsByElement.get(el);
  const transMap = translatedAttrsByElement.get(el);
  if (!origMap) return;
  for (const [attr, origVal] of origMap.entries()) {
    if (el.getAttribute(attr) === transMap?.get(attr)) {
      el.setAttribute(attr, origVal);
    }
  }
  originalAttrsByElement.delete(el);
  translatedAttrsByElement.delete(el);
}

/**
 * Activates live, React-safe Khmer translation across the DOM tree.
 * Safe with React 19: only updates Text.nodeValue and string attributes in place, never adds/removes nodes.
 */
export function enableKhmerDomTranslation(rootNode?: HTMLElement | null): void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  const target = rootNode ?? document.body;
  if (!target) return;

  if (originalDocumentTitle === null && document.title) {
    originalDocumentTitle = document.title;
  }
  if (document.title) {
    document.title = translateTextToKhmer(originalDocumentTitle ?? document.title);
  }

  isApplying = true;
  try {
    translateSubtree(target);
  } finally {
    isApplying = false;
  }

  if (activeObserver) {
    activeObserver.disconnect();
  }

  activeObserver = new MutationObserver((mutations) => {
    if (isApplying) return;
    isApplying = true;
    try {
      for (const m of mutations) {
        if (m.type === 'characterData' && m.target.nodeType === 3) {
          translateTextNode(m.target as Text);
        } else if (m.type === 'attributes' && m.target.nodeType === 1) {
          translateElementAttributes(m.target as Element);
        } else if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            translateSubtree(added);
          }
        }
      }
    } finally {
      isApplying = false;
    }
  });

  activeObserver.observe(target, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATED_ATTRIBUTES]
  });
}

/**
 * Disconnects live Khmer DOM translation and losslessly restores original English strings.
 */
export function disableKhmerDomTranslation(rootNode?: HTMLElement | null): void {
  if (activeObserver) {
    activeObserver.disconnect();
    activeObserver = null;
  }
  if (typeof document === 'undefined') return;
  if (originalDocumentTitle !== null) {
    document.title = originalDocumentTitle;
    originalDocumentTitle = null;
  }
  const target = rootNode ?? document.body;
  if (!target) return;

  isApplying = true;
  try {
    restoreSubtree(target);
  } finally {
    isApplying = false;
  }
}
