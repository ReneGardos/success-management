import type { loadLocations } from "@/lib/backend/shifts"

export type Location = Awaited<ReturnType<typeof loadLocations>>["locations"][number]

/** The form for one location. Used when it is created by hand and on its own page. */
export default function LocationFields({ location, customers }: { location?: Location; customers: { id: string; label: string }[] }) {
  return (
    <div className="admin-form-grid">
      {location && <input type="hidden" name="id" value={location.id} />}
      <label>Navn *<input name="name" required defaultValue={location?.name} placeholder="Fx Nordic Tech – kontor" /></label>
      <label>Adresse *<input name="address" required defaultValue={location?.address} placeholder="Vejnavn 1, 8600 Silkeborg" /></label>
      <label className="span-2">Kunde (kan følge besøg og rapporter i kundeportalen)<select name="customer_id" defaultValue={location?.customer_id ?? ""}><option value="">Ingen kunde valgt</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
      <label>Kontaktperson<input name="contact_name" defaultValue={location?.contact_name ?? ""} /></label>
      <label>Kontakttelefon<input name="contact_phone" type="tel" defaultValue={location?.contact_phone ?? ""} /></label>
      <h3 className="span-2">Sådan kommer man ind</h3>
      <label>Dørkode / nøgleboks-kode<input name="door_code" defaultValue={location?.door_code ?? ""} placeholder="Fx 4821#" autoComplete="off" /></label>
      <label>Alarm (kode og hvordan)<input name="alarm_code" defaultValue={location?.alarm_code ?? ""} placeholder="Fx 1234 + OFF, panel til højre for døren" autoComplete="off" /></label>
      <label>Nøgle<input name="key_info" defaultValue={location?.key_info ?? ""} placeholder="Fx nøgleboks ved bagdøren, nøgle nr. 12" /></label>
      <label>Parkering<input name="parking_info" defaultValue={location?.parking_info ?? ""} placeholder="Fx gæsteparkering i gården" /></label>
      <label className="span-2">Adgang – øvrigt<textarea name="access_notes" rows={2} defaultValue={location?.access_notes ?? ""} placeholder="Hvilken indgang, hvor rengøringsrummet er, hvem man melder sig hos…" /></label>
      <label className="span-2">Sådan gør vi her (vises på vagten)<textarea name="instructions" rows={4} defaultValue={location?.instructions ?? ""} placeholder={"Fx\nStart i køkkenet.\nBrug kun den grønne klud på toiletterne.\nLås og slå alarmen til, når du går."} /></label>
      <p className="span-2" style={{ margin: 0, fontSize: ".85rem", opacity: 0.75 }}>Koder vises kun for medarbejdere, der er sat på en vagt på stedet – ikke på ledige vagter.</p>
      <h3 className="span-2">Fakturering</h3>
      <label>Pris ekskl. moms<input name="billing_price" inputMode="decimal" defaultValue={location?.billing_price != null ? String(location.billing_price).replace(".", ",") : ""} placeholder="Tom, hvis stedet er med i en fast aftale" /></label>
      <label>Prisen er pr.<select name="billing_unit" defaultValue={location?.billing_unit ?? "visit"}><option value="visit">besøg</option><option value="hour">time (godkendte timer)</option></select></label>
      <label className="span-2">Fakturér besøg fra og med<input name="billing_from" type="date" defaultValue={location?.billing_from ?? ""} /></label>
      <h3 className="span-2">Check-in og check-ud</h3>
      <label>Radius i meter (bruges kun, hvis grunden ikke er valgt på kortet)<input name="radius_m" type="number" min={50} max={2000} defaultValue={location?.radius_m ?? 200} /></label>
      <label className="admin-check-row"><input type="checkbox" name="require_gps" defaultChecked={location?.require_gps !== false} /> Medarbejderen kan kun tjekke ind på virksomhedens grund</label>
      <label className="admin-check-row span-2"><input type="checkbox" name="checkout_checklist" defaultChecked={location?.checkout_checklist !== false} /> Tjeklisten skal gennemgås, før medarbejderen kan tjekke ud</label>
      <div className="admin-form-actions span-2"><button type="submit" className="admin-primary">Gem sted</button></div>
    </div>
  )
}
