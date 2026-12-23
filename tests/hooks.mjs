// Lets Node run the TypeScript sources directly: resolves "@/..." and replaces the database client, so tests never touch real data.
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { pathToFileURL, fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
const root = join(dirname(fileURLToPath(import.meta.url)), "..")
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@/lib/supabase/admin") return { url: "data:text/javascript,export const createAdminClient=()=>{if(globalThis.testDb)return globalThis.testDb;throw new Error('no database in tests')}", shortCircuit: true }
    if (spec.startsWith("@/")) for (const ext of [".ts", ".tsx"]) { const f = join(root, spec.slice(2) + ext); if (existsSync(f)) return { url: pathToFileURL(f).href, shortCircuit: true } }
    return next(spec, ctx)
  },
})
