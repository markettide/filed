// The checkout button is a client component, so a function it calls but
// never defines fails only in the reader's browser, after the order exists
// ("loadCashfreeSdk is not defined", December 2026). The build does not catch
// that. This test does: every plain function call in the file must be defined
// in it, imported into it, or a browser/JS global.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = ["app/pricing/CashfreeCheckout.jsx", "app/profile/page.jsx"];

const GLOBALS = new Set([
  // language and browser
  "fetch", "Promise", "Error", "Boolean", "Number", "String", "Object", "Array",
  "Date", "JSON", "Math", "CustomEvent", "URL", "setTimeout", "clearTimeout",
  "encodeURIComponent", "parseInt", "parseFloat", "require",
  // keywords that look like calls
  "if", "for", "while", "switch", "catch", "function", "return", "typeof", "await", "async", "new",
]);

for (const file of files) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")          // block comments
    .replace(/(^|[^:])\/\/.*$/gm, "$1")         // line comments, keep URLs
    .replace(/`(?:\\.|[^`\\])*`/g, "``")         // template strings
    .replace(/"(?:\\.|[^"\\])*"/g, '""')         // string literals
    .replace(/'(?:\\.|[^'\\])*'/g, "''");

  const defined = new Set();
  for (const m of source.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)/g)) defined.add(m[1]);
  for (const m of source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) defined.add(m[1]);
  for (const m of source.matchAll(/\b(?:const|let|var)\s*\[([^\]]+)\]/g)) {
    for (const name of m[1].split(",")) defined.add(name.trim());
  }
  for (const m of source.matchAll(/\b(?:const|let|var)\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(",")) defined.add(part.split(":").pop().trim());
  }
  for (const m of source.matchAll(/import\s+([\s\S]*?)\s+from/g)) {
    for (const name of m[1].replace(/[{}]/g, ",").split(",")) {
      const local = name.split(/\s+as\s+/).pop().trim();
      if (local) defined.add(local);
    }
  }
  // Parameters of arrow functions and functions, e.g. (event) => or function x(a, b)
  for (const m of source.matchAll(/\(([^()]*)\)\s*=>/g)) {
    for (const p of m[1].split(",")) defined.add(p.replace(/[{}=].*/, "").trim());
  }
  for (const m of source.matchAll(/\b([A-Za-z_$][\w$]*)\s*=>/g)) defined.add(m[1]);

  const missing = new Set();
  for (const m of source.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = m[2];
    if (!defined.has(name) && !GLOBALS.has(name)) missing.add(name);
  }
  assert.deepEqual([...missing], [], `${file} calls functions it never defines or imports`);
}

console.log("Checkout component: all calls resolve");
