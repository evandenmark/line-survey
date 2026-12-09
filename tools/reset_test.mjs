// Deletes every listener and answer of the two TEST surveys, so a test can start clean.
// It refuses any survey whose id doesn't start with "test".
//
//   node tools/reset_test.mjs            this computer
//   node tools/reset_test.mjs --remote   Cloudflare

import { query } from "./d1.mjs";

const remote = process.argv.includes("--remote");
for (const id of ["test1", "test2"]) {
  if (!id.startsWith("test")) throw new Error("only test surveys can be reset");
  query(`DELETE FROM answers WHERE survey = '${id}'`, { remote });
  query(`DELETE FROM listeners WHERE survey = '${id}'`, { remote });
}
console.log(`test1 and test2 are empty (${remote ? "Cloudflare" : "this computer"})`);
