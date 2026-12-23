/** Danish addresses as people type and say them. Pure functions: no network, no database. */
export type OfficialHit = { id: string; label: string; street: string; number: string; postalCode: string; city: string }

const LEAD = /^\s*(?:(?:hej|ok|okay)[\s,]+)?(?:jarvis[\s,.:!]*)?(?:(?:kan|vil|gider)\s+du\s+)?(?:(?:lige|venligst)\s+)?(?:tilføj|tilføje|opret|oprette|registrer|registrér|indsæt)(?=\s)\s*/i
const NOUN = /^(?:(?:et|en|den|det|vores)\s+)?(?:her\s+)?(?:(?:nyt|ny|nye)\s+)?[\p{L}-]*(?:lokation|arbejdssted|kundested|rengøringssted|sted|adresse)(?:en|et|n)?(?=[\s:,])[\s:,]*/iu
const LINK = /^(?:på|med|ved|i|adressen)\s+/i

/** "JARVIS, tilføj en ny rengøringslokation på Bredgade 20 i Herning." → "Bredgade 20 i Herning". Null when it is not such a command. */
export function addCommand(text: string): string | null {
  const m = text.match(LEAD)
  if (!m) return null
  const rest = tidy(text.slice(m[0].length).replace(NOUN, ""))
  return /^\p{L}.*\d/u.test(rest) ? rest : null
}
function tidy(text: string) {
  let t = text.trim().replace(/[.!?]+$/, "")
  while (LINK.test(t)) t = t.replace(LINK, "")
  return t.replace(/\s+/g, " ").trim()
}
/** What to look up: the command around the address is removed, if there is one. */
export const cleanQuery = (text: string) => (addCommand(text) ?? tidy(text)).slice(0, 160)

const FLOOR = /(?:^|[\s,])(?:(?:\d{1,2}\.|st\.?|kl\.?)(?:\s*sal)?(?:\s*(?:tv|th|mf)\.?)?|\d{1,2}\.?\s*sal|tv\.?|th\.?|mf\.?)(?=$|[\s,])/gi

/** Street, house number, postcode and town. The town may be written with or without "i" and a comma. */
export function splitAddress(text: string) {
  const m = cleanQuery(text).match(/^(\D+?)\s*(\d{1,3}(?:[a-zæøå]|\s(?!i[\s,])[a-zæøå])?)(?=$|[\s,.])(.*)$/i)
  if (!m) return { street: cleanQuery(text), number: null as string | null, postalCode: null as string | null, town: "" }
  const rest = m[3].replace(FLOOR, " ").replace(/\b(?:danmark|denmark)\b/gi, " ")
  const postalCode = rest.match(/(?:^|\D)(\d{4})(?!\d)/)?.[1] ?? null
  const town = rest.replace(/\d{4}/, " ").replace(/[,.]/g, " ").replace(/^\s*i\s+/i, " ").replace(/\s+/g, " ").trim()
  return { street: m[1].replace(/,\s*$/, "").trim(), number: m[2].replace(/\s/g, "").toUpperCase(), postalCode, town }
}

/** "Bredgade 20, Nexø, 3730 Nexø" → postcode and post town. */
export function parseLabel(label: string) {
  const m = label.match(/(\d{4})\s+([^,]+)$/)
  return { postalCode: m?.[1] ?? "", city: m?.[2].trim() ?? "" }
}

const same = (a: string, b: string) => a.localeCompare(b, "da", { sensitivity: "accent" }) === 0
const norm = (s: string) => s.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim()

/** The register does not sort by town, so it is done here. `exact` is set only when one single address fits everything that was written. */
export function rankHits(hits: OfficialHit[], text: string): { hits: OfficialHit[]; exact: OfficialHit | null; townMissed: boolean } {
  const q = splitAddress(text)
  const town = norm(q.town)
  const inTown = (h: OfficialHit) => (!q.postalCode || h.postalCode === q.postalCode) && (!town || norm(h.city).startsWith(town) || town.startsWith(norm(h.city)) || norm(h.label).includes(`, ${town},`) || h.label.toLowerCase().split(",").slice(1, -1).some((p) => norm(p) === town))
  const placed = q.postalCode || town ? hits.filter(inTown) : hits
  const townMissed = placed.length === 0 && hits.length > 0
  const list = townMissed ? hits : placed
  const isExact = (h: OfficialHit) => Boolean(q.number) && same(h.number, q.number!) && same(h.street, q.street)
  const sorted = list.map((h, i) => ({ h, i, e: isExact(h) ? 0 : 1 })).sort((a, b) => a.e - b.e || a.i - b.i).map((x) => x.h)
  const fits = townMissed ? [] : list.filter(isExact)
  return { hits: sorted, exact: fits.length === 1 ? fits[0] : null, townMissed }
}

export const sameAddress = (a: string, b: string) => {
  const x = splitAddress(a), y = splitAddress(b)
  return Boolean(x.number && y.number) && same(x.street, y.street) && same(x.number!, y.number!) && (!x.postalCode || !y.postalCode || x.postalCode === y.postalCode) && Boolean((x.postalCode && y.postalCode) || (x.town && y.town && same(x.town, y.town)))
}

/** Municipality codes are fixed reference data (98 municipalities + Christiansø). */
const MUNICIPALITIES: Record<string, string> = Object.fromEntries("0101 København|0147 Frederiksberg|0151 Ballerup|0153 Brøndby|0155 Dragør|0157 Gentofte|0159 Gladsaxe|0161 Glostrup|0163 Herlev|0165 Albertslund|0167 Hvidovre|0169 Høje-Taastrup|0173 Lyngby-Taarbæk|0175 Rødovre|0183 Ishøj|0185 Tårnby|0187 Vallensbæk|0190 Furesø|0201 Allerød|0210 Fredensborg|0217 Helsingør|0219 Hillerød|0223 Hørsholm|0230 Rudersdal|0240 Egedal|0250 Frederikssund|0253 Greve|0259 Køge|0260 Halsnæs|0265 Roskilde|0269 Solrød|0270 Gribskov|0306 Odsherred|0316 Holbæk|0320 Faxe|0326 Kalundborg|0329 Ringsted|0330 Slagelse|0336 Stevns|0340 Sorø|0350 Lejre|0360 Lolland|0370 Næstved|0376 Guldborgsund|0390 Vordingborg|0400 Bornholm|0410 Middelfart|0411 Christiansø|0420 Assens|0430 Faaborg-Midtfyn|0440 Kerteminde|0450 Nyborg|0461 Odense|0479 Svendborg|0480 Nordfyns|0482 Langeland|0492 Ærø|0510 Haderslev|0530 Billund|0540 Sønderborg|0550 Tønder|0561 Esbjerg|0563 Fanø|0573 Varde|0575 Vejen|0580 Aabenraa|0607 Fredericia|0615 Horsens|0621 Kolding|0630 Vejle|0657 Herning|0661 Holstebro|0665 Lemvig|0671 Struer|0706 Syddjurs|0707 Norddjurs|0710 Favrskov|0727 Odder|0730 Randers|0740 Silkeborg|0741 Samsø|0746 Skanderborg|0751 Aarhus|0756 Ikast-Brande|0760 Ringkøbing-Skjern|0766 Hedensted|0773 Morsø|0779 Skive|0787 Thisted|0791 Viborg|0810 Brønderslev|0813 Frederikshavn|0820 Vesthimmerlands|0825 Læsø|0840 Rebild|0846 Mariagerfjord|0849 Jammerbugt|0851 Aalborg|0860 Hjørring".split("|").map((x) => [x.slice(0, 4), x.slice(5)]))
export const municipalityName = (code: string | null | undefined) => (code ? MUNICIPALITIES[code] ?? null : null)
export const municipalityCodeFor = (town: string) => { const t = norm(town); return t.length < 3 ? null : Object.entries(MUNICIPALITIES).find(([, n]) => norm(n) === t || norm(n).split("-").includes(t))?.[0] ?? null }
