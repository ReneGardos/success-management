"use client"

import { useEffect } from "react"

/**
 * On phones every table row becomes a small card without the column headings.
 * This copies the heading onto each cell, so the numbers say what they are.
 */
export default function TableLabels() {
  useEffect(() => {
    const root = document.querySelector(".adm-content")
    if (!root) return
    const label = () => {
      for (const table of root.querySelectorAll<HTMLTableElement>(".crm-table")) {
        const heads = [...(table.tHead?.rows[0]?.cells ?? [])]
        if (!heads.length) continue
        for (const body of table.tBodies) for (const row of body.rows) {
          if (row.cells.length !== heads.length) continue
          ;[...row.cells].forEach((cell, i) => {
            const text = i ? heads[i].textContent?.trim() ?? "" : ""
            if ((cell.dataset.label ?? "") !== text) cell.dataset.label = text
            const none = i > 0 && cell.textContent?.trim() === "–"
            if (cell.hasAttribute("data-none") !== none) cell.toggleAttribute("data-none", none)
          })
        }
      }
    }
    label()
    let frame = 0
    const seen = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(label) })
    seen.observe(root, { childList: true, subtree: true, characterData: true })
    return () => { seen.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  return null
}
