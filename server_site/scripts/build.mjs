import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const page = await readFile(resolve(root, "client.html"), "utf8");
const worker = await readFile(resolve(root, "worker/index.js"), "utf8");
const out = resolve(root, "dist");
await mkdir(resolve(out, "server"), { recursive: true });
await mkdir(resolve(out, ".openai"), { recursive: true });
await mkdir(resolve(out, "drizzle"), { recursive: true });
await writeFile(resolve(out, "server/index.js"), "const page = " + JSON.stringify(page) + ";\n" + worker);
await copyFile(resolve(root, ".openai/hosting.json"), resolve(out, ".openai/hosting.json"));
await copyFile(resolve(root, "drizzle/0000_fridge_data.sql"), resolve(out, "drizzle/0000_fridge_data.sql"));
console.log("Built server with page and database migration");

