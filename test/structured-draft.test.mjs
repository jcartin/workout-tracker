import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {validateDraft,draftFormat} from "../src/structured-draft.mjs";
import {acceptDraft} from "../src/draft-targets.mjs";
import {targets} from "../src/prescription.ts";
import {z} from "zod";

const file=new URL("../examples/workout-draft.json",import.meta.url);
test("published v1 contract matches the local validator",()=>{
  assert.deepEqual(JSON.parse(readFileSync(new URL("../schemas/workout-draft-v1.json",import.meta.url))),z.toJSONSchema(draftFormat));
});
test("correcting a planned set preserves the other set",()=>{
 const d=validateDraft(JSON.parse(readFileSync(file)));
 const edited=structuredClone(d);
 edited.blocks[0].exercises[0].sets[1].amount.max=12;
 const accepted=acceptDraft(edited,"2025-01-02");
 assert.deepEqual(targets(accepted.exercises[0]).map(t=>t.count),["8–10","8–12"]);
 assert.deepEqual(d.blocks[0].exercises[0].sets.map(s=>s.amount.max),[10,10]);
});
test("invalid references, uncovered source lines and inverted ranges are rejected",()=>{
 const d={version:1,date:null,source:"Squat\n3X8",blocks:[{name:"Block A",exercises:[{name:"Squat",lines:[1],sets:[{kind:"working",amount:{min:8,max:8},unit:"reps",lines:[2]}],cues:[],rest:[],ramps:[]}]}],circuits:[],notes:[],unresolved:[]};
 assert.throws(()=>validateDraft({...d,source:d.source+"\nUnknown"}),/Unaccounted/);
 assert.throws(()=>validateDraft({...d,circuits:[{lines:[2],members:[2],rounds:{min:1,max:2}}]}),/membership/);
 d.blocks[0].exercises[0].sets[0].amount.min=9;
 assert.throws(()=>validateDraft(d),/below minimum/);
});
