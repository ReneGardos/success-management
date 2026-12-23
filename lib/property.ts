/** Facts about a property, each with where it comes from and how sure it is. Pure functions. */
export type FieldStatus = "confirmed" | "found" | "estimated" | "missing" | "check"
export type PropertyField = { value: string | number | null; status: FieldStatus; source: string | null; at: string | null; note?: string }
export const FIELD_LABELS = {
  municipality: "Kommune", cadastral: "Matrikel", land_area_m2: "Grundareal", building_area_m2: "Bygningsareal", footprint_m2: "Bygningens grundplan",
  building_type: "Bygningstype", usage: "Bolig eller erhverv", building_count: "Antal bygninger", floors: "Etager", building_year: "Byggeår",
} as const
export type FieldKey = keyof typeof FIELD_LABELS
export type PropertyData = Partial<Record<FieldKey, PropertyField>>
export const STATUS_LABELS: Record<FieldStatus, string> = { confirmed: "Bekræftet", found: "Automatisk fundet", estimated: "Estimeret", missing: "Mangler data", check: "Kræver manuel kontrol" }
export const EDITABLE = ["land_area_m2", "building_area_m2", "building_type", "floors", "building_year"] as const satisfies readonly FieldKey[]

export function showValue(key: FieldKey, f: PropertyField) {
  if (f.value === null || f.value === "") return "–"
  if (typeof f.value === "number" && key.endsWith("_m2")) return `${f.status === "estimated" ? "ca. " : ""}${f.value.toLocaleString("da-DK")} m²`
  return String(f.value)
}

export type Building = { status?: string | number | null; use: string | null; year: number | null; total: number | null; home: number | null; business: number | null; footprint: number | null; floors: number | null }

const USES: Record<string, string> = {
  110: "Stuehus til landbrugsejendom", 120: "Fritliggende enfamiliehus", 121: "Sammenbygget enfamiliehus", 122: "Fritliggende enfamiliehus i tæt-lav bebyggelse", 130: "Række-, kæde- eller dobbelthus", 131: "Række- og kædehus", 132: "Dobbelthus", 140: "Etagebolig", 150: "Kollegium", 160: "Boligbygning til døgninstitution", 185: "Anneks", 190: "Anden bygning til helårsbeboelse",
  320: "Kontor, handel eller lager", 321: "Kontor", 322: "Detailhandel", 323: "Lager", 324: "Butikscenter", 325: "Tankstation", 329: "Anden bygning til kontor, handel og lager", 330: "Hotel, restaurant eller service", 331: "Hotel, kro eller konferencecenter", 332: "Bed & breakfast", 333: "Restaurant eller café", 334: "Privat servicevirksomhed", 339: "Anden bygning til serviceerhverv",
  411: "Biograf, teater eller koncertsted", 412: "Museum", 413: "Bibliotek", 414: "Kirke", 415: "Forsamlingshus", 421: "Grundskole", 422: "Universitet", 429: "Anden bygning til undervisning", 431: "Hospital", 432: "Hospice eller behandlingshjem", 433: "Sundhedscenter eller lægehus", 441: "Daginstitution", 510: "Sommerhus", 521: "Feriecenter eller ferielejligheder",
  531: "Klubhus", 532: "Svømmehal", 533: "Idrætshal", 910: "Garage", 920: "Carport", 930: "Udhus", 940: "Drivhus", 950: "Overdækket areal", 960: "Udestue", 970: "Tiloversbleven landbrugsbygning",
}
const GROUPS: [RegExp, string][] = [[/^21\d$/, "Landbrugsbygning"], [/^22\d$/, "Industri eller værksted"], [/^23\d$/, "Forsyning og teknik"], [/^29\d$/, "Anden bygning til produktion"], [/^3[19]\d$/, "Transport"], [/^41\d$/, "Kultur"], [/^42\d$/, "Undervisning"], [/^43\d$/, "Sundhed"], [/^44\d$/, "Institution"], [/^5[0-2]\d$/, "Ferieformål"], [/^53\d$/, "Idræt"]]
export const useLabel = (code: string | null) => (!code ? null : USES[code] ?? GROUPS.find(([r]) => r.test(code))?.[1] ?? `Anvendelseskode ${code}`)
/** Sheds, carports and garages do not describe the place. */
const minor = (b: Building) => /^9[1-6]\d$/.test(b.use ?? "")
const sum = (rows: Building[], k: "total" | "home" | "business") => { const v = rows.map((r) => r[k]).filter((n): n is number => typeof n === "number"); return v.length ? v.reduce((a, b) => a + b, 0) : null }

/** The buildings registered on the address → the fields shown to the office. */
export function fromBuildings(all: Building[], at: string): PropertyData {
  const source = "BBR"
  const main = all.filter((b) => !minor(b)).length ? all.filter((b) => !minor(b)) : all
  if (!main.length) return {}
  const big = [...main].sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0]
  const many = main.length > 1 ? `Største af ${main.length} bygninger` : undefined
  const f = (value: string | number | null, note?: string): PropertyField => (value === null ? { value: null, status: "missing", source, at } : { value, status: "found", source, at, ...(note ? { note } : {}) })
  const home = sum(main, "home") ?? 0, business = sum(main, "business") ?? 0
  const floors = Math.max(0, ...main.map((b) => b.floors ?? 0))
  // 1000 is what BBR holds when the year is unknown.
  const year = big.year && big.year > 1000 ? big.year : null
  return {
    building_area_m2: f(sum(main, "total"), main.length > 1 ? `${main.length} bygninger lagt sammen` : undefined),
    building_type: f(useLabel(big.use), many),
    usage: f(home && business ? "Både bolig og erhverv" : business ? "Erhverv" : home ? "Bolig" : null),
    building_count: f(all.length, "Bygninger registreret på netop denne adresse"),
    floors: f(floors || null, floors && many ? "Højeste bygning" : undefined),
    building_year: f(year, year ? many : undefined),
  }
}

/** Which ready-made checklist fits the building. Only a suggestion. */
export function suggestChecklist(type: string | number | null | undefined): string | null {
  const t = String(type ?? "").toLowerCase()
  if (/etagebolig|kollegium/.test(t)) return "trappe"
  if (/kontor|servicevirksomhed|lægehus/.test(t)) return "kontor"
  if (/detailhandel|butik/.test(t)) return "butik"
  if (/sommerhus|ferie|bed & breakfast/.test(t)) return "udlejning"
  if (/enfamiliehus|rækkehus|række-|dobbelthus|stuehus/.test(t)) return "privat"
  return null
}

/** An official lookup never overwrites what a person has confirmed. */
export const mergeProperty = (old: PropertyData, fresh: PropertyData): PropertyData => ({ ...old, ...Object.fromEntries(Object.entries(fresh).filter(([k, f]) => old[k as FieldKey]?.status !== "confirmed" && !(f.value === null && old[k as FieldKey]?.value))) })

const int = (f?: PropertyField) => (typeof f?.value === "number" && Number.isFinite(f.value) ? Math.round(f.value) : null)
/** The searchable columns that follow from the fields. Estimates are kept out of them. */
export function propertyColumns(p: PropertyData) {
  const sure = (f?: PropertyField) => (f && f.status !== "estimated" ? f : undefined)
  return { land_area_m2: int(sure(p.land_area_m2)), building_area_m2: int(sure(p.building_area_m2)), building_type: sure(p.building_type)?.value ? String(p.building_type!.value).slice(0, 120) : null, building_year: int(sure(p.building_year)), floors: int(sure(p.floors)) }
}
