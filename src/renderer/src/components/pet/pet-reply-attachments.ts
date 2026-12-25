import type { Element, Root } from 'hast'

// Collapse runs after Markdown parsing so code examples and ordinary web links stay intact.
export function collapsePetAttachments() {
  return (tree: Root) => {
    let inRun = false
    function visit(parent: Root | Element) {
      for (let i = 0; i < parent.children.length; i++) {
        const node = parent.children[i]
        if (node.type === 'text' && !node.value.trim()) {
          continue
        }
        if (node.type !== 'element') {
          inRun = false
          continue
        }
        if (
          node.tagName === 'img' ||
          (node.tagName === 'a' && !/^https?:\/\//i.test(String(node.properties.href)))
        ) {
          if (inRun) {
            parent.children.splice(i--, 1)
          }
          inRun = true
          continue
        }
        if (node.tagName === 'p') {
          visit(node)
          if (node.children.every((child) => child.type === 'text' && !child.value.trim())) {
            parent.children.splice(i--, 1)
          }
          continue
        }
        inRun = false
        if (node.tagName !== 'a') {
          visit(node)
        }
        inRun = false
      }
    }
    visit(tree)
  }
}
