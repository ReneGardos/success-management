/** Shown at once when a menu item is tapped, while the page's data loads. */
export default function Loading() {
  return (
    <main className="admin-shell crm adm-sk" aria-busy="true" aria-label="Indlæser">
      <i style={{ height: 34, width: "45%" }} />
      <div><i style={{ height: 104 }} /><i style={{ height: 104 }} /></div>
      <i style={{ height: 180 }} />
      <i style={{ height: 180 }} />
    </main>
  )
}
