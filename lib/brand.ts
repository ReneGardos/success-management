import type { CSSProperties } from "react"
import type { Org } from "@/lib/org"

const hex = /^#[0-9a-f]{6}$/i
const safe = (value: string | null | undefined, fallback: string) => (value && hex.test(value) ? value : fallback)

/** Perceived lightness, 0–1 (WCAG relative luminance). */
export function luminance(color: string) {
  const c = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
/** The company's colour for the menu, darkened until white text is easy to read on it. */
export function menuColor(primary: string) {
  let c = safe(primary, "#102D46")
  while (luminance(c) > 0.1) c = `#${[1, 3, 5].map((i) => Math.floor(parseInt(c.slice(i, i + 2), 16) * 0.9).toString(16).padStart(2, "0")).join("")}`
  return c
}

/** CSS variables for the organization's colours, applied on the admin frame and portals. */
export function brandStyle(org: Pick<Org, "color_primary" | "color_accent" | "color_background" | "color_muted">): CSSProperties {
  const primary = safe(org.color_primary, "#102D46")
  const accent = safe(org.color_accent, "#C6A467")
  return {
    ["--adm-primary" as string]: primary,
    ["--adm-side" as string]: menuColor(primary),
    ["--adm-primary-dark" as string]: `color-mix(in srgb, ${primary} 72%, #000)`,
    ["--adm-primary-light" as string]: `color-mix(in srgb, ${primary} 80%, #fff)`,
    ["--adm-gold" as string]: accent,
    ["--adm-gold-dark" as string]: `color-mix(in srgb, ${accent} 72%, #000)`,
    ["--adm-gold-light" as string]: `color-mix(in srgb, ${accent} 40%, #fff)`,
    ["--adm-info" as string]: `color-mix(in srgb, ${primary} 80%, #fff)`,
    ["--adm-warning" as string]: accent,
    ["--adm-body" as string]: safe(org.color_background, "#F7F5F0"),
    ["--adm-success" as string]: safe(org.color_muted, "#5E7A69"),
    ["--quote-primary" as string]: primary,
    ["--quote-accent" as string]: accent,
  }
}

export const isHexColor = (value: string) => hex.test(value)
