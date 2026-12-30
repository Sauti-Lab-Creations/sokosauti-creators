import { defineConfig } from "drizzle-kit";

// drizzle-kit only: `generate` and `check` read the files under drizzle/ and need no database.
// A command that connects (`push`, `pull`, `migrate`, `studio`) reads the connection string from
// DATABASE_URL in the shell. It is not a Worker secret and the app never reads it.
export default defineConfig({
  dialect: "postgresql",
  schema: "./drizzle/schema.ts",
  out: "./drizzle/migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
