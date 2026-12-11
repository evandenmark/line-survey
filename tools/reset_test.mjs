// Deletes every listener and answer of the TEST surveys, and every label of the test label sets,
// so a test can start clean.
// It refuses any survey whose id doesn't start with "test".
//
//   node tools/reset_test.mjs            this computer
//   node tools/reset_test.mjs --remote   Cloudflare

import { query } from "./d1.mjs";

const remote = process.argv.includes("--remote");
for (const id of ["test1", "test2", "test3", "test4", "test5", "test6", "test7"]) {
  if (!id.startsWith("test")) throw new Error("only test surveys can be reset");
  query(`DELETE FROM answers WHERE survey = '${id}'`, { remote });
  query(`DELETE FROM listeners WHERE survey = '${id}'`, { remote });
}
// The test label sets too.
query("DELETE FROM labels WHERE label_set LIKE 'labels-test-%'", { remote });
console.log(`test1 to test7 and the test label sets are empty (${remote ? "Cloudflare" : "this computer"})`);
