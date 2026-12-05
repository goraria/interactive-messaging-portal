import type { Query } from "drizzle-orm"
import { drizzle } from "drizzle-orm/postgres-js"
import { vi } from "vitest"

export function mockDrizzleQueries(execute: (query: Query) => Promise<unknown>) {
  const database = drizzle.mock()
  vi.spyOn(database._.session, "prepareQuery").mockImplementation((query) =>
    ({ execute: () => execute(query) }) as ReturnType<typeof database._.session.prepareQuery>
  )
  return database
}
