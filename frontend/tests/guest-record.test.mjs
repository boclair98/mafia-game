import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../lib/guestRecord.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const { guestFinish, appendFinish, parseGuestRecord, GUEST_LIMIT } =
  await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

const first = { phase: "gameover", phase_id: "a", winner: "citizen", me: { role: "detective", ranked: false } };

test("a member, spectator or unconfirmed seat cannot increment the guest record", () => {
  for (const me of [{role:"detective", ranked:true}, {role:"spectator", ranked:false}, {role:"doctor"}]) {
    assert.equal(guestFinish({...first, me}), null);
  }
  assert.equal(guestFinish({...first, phase:"vote"}), null);
  assert.equal(guestFinish({...first, winner:null}), null);
  assert.deepEqual(guestFinish({...first, me:{role:"trickster",ranked:false}}), {id:"a",won:false});
  assert.deepEqual(guestFinish({...first, me:{role:"trickster",ranked:false}, winner:"trickster"}), {id:"a",won:true});
});

test("guest results survive A, B, reopen A with no role, nickname or room retained", () => {
  const a = guestFinish(first);
  const b = guestFinish({...first, phase_id:"b",winner:"mafia"});
  const stored = JSON.stringify(appendFinish(appendFinish([], a), b));
  const restored = parseGuestRecord(stored);
  assert.equal(appendFinish(restored, a), restored);
  assert.deepEqual(restored, [{id:"a",won:true},{id:"b",won:false}]);
  assert.deepEqual(parseGuestRecord('{"games":9,"wins":6}'), []);
  assert.deepEqual(parseGuestRecord('not JSON'), []);
  assert.equal(Array.from({length:120}).reduce((rows, _, i) =>
    appendFinish(rows, {id:String(i),won:false}), []).length, GUEST_LIMIT);
});
