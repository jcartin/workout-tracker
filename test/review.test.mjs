import test from "node:test";
import assert from "node:assert/strict";
import {reviewWorkout} from "../src/review.ts";
import {targets} from "../src/prescription.ts";

test("identical text is interpreted by occurrence and reapplied once", () => {
  const source = "A.) Press\n3X8\nUnclear instruction\nB.) Row\n3X8\nUnclear instruction\nC.) Squat";
  const actions = [
    {type:"edit",line:0,field:"name",value:"My press"},
    {type:"remove",line:6},
    {type:"choice",line:2,kind:"set",value:"1X15",target:0,original:"Unclear instruction"},
  ];
  for (let i=0;i<2;i++) {
    const reviewed=reviewWorkout(source,"2026-12-08",actions);
    assert.deepEqual(reviewed.exercises.map(e=>e.name),["My press","Row"]);
    assert.equal(targets(reviewed.exercises[0]).length,4);
    assert.deepEqual(reviewed.issues.map(i=>i.line),[5]);
  }
  const undone=reviewWorkout(source,"2026-12-08",actions.slice(0,2));
  assert.equal(targets(undone.exercises[0]).length,3);
  assert.deepEqual(undone.issues.map(i=>i.line),[2,5]);
  const removed=reviewWorkout(source,"2026-12-08",[...actions,{type:"remove",line:0}]);
  assert.ok(removed.issues.some(i=>i.line===2));
});
