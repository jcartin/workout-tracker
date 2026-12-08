// Developers can keep personal regression cases in this ignored directory.
import { existsSync, readdirSync } from "node:fs";
const directory = new URL("./private/", import.meta.url);
if (existsSync(directory)) {
  for (const file of readdirSync(directory).filter(name => name.endsWith(".test.mjs")))
    await import(new URL(file, directory));
}
