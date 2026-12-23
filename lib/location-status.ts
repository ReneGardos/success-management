/** What a location still lacks before staff can work there without calling the office. */
export type LocationState = { customer_id?: string | null; lat: number | null; door_code?: string | null; key_info?: string | null; access_notes?: string | null; boundary?: unknown }
export function missingOn(l: LocationState, hasTasks: boolean): string[] {
  return [
    !l.customer_id && "kunde",
    l.lat === null && "position",
    l.lat !== null && !l.boundary && "grund på kortet",
    !(l.door_code || l.key_info || l.access_notes) && "adgang",
    !hasTasks && "tjekliste",
  ].filter((x): x is string => Boolean(x))
}
