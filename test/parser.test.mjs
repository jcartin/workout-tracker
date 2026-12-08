import test from "node:test";
import assert from "node:assert/strict";
import { parse, sample } from "../src/parser.ts";

test("mixed SMS line breaks, optional warm-up rounds and labeled cardio", () => {
  const source = "4 min cycle\n\n8 step ups\u202812 calf raises\u2028X1-2\n\nA1.) Cable row\u20283X9 @ steady\n*pause briefly\n\nB.) Z2\u202810-12 min easy walk";
  const workout = parse(source, "2025-01-02");
  assert.equal(workout.source, source);
  assert.deepEqual(workout.warnings, []);
  assert.equal(workout.exercises.length, 5);
  const [bike, step, calf, row, cardio] = workout.exercises;
  assert.equal(bike.circuit, undefined);
  for (const card of [step, calf]) {
    assert.equal(card.circuit, 1);
    assert.equal(card.minRounds, 1);
    assert.equal(card.rounds, 2);
  }
  assert.equal(row.notes, "pause briefly");
  assert.equal(cardio.plan, "10-12 min");
});

test("original example keeps fixed circuit rounds and its drop set", () => {
  const { exercises } = parse(sample, "2026-12-08");
  assert.equal(exercises[1].rounds, 2);
  assert.match(exercises.find(e => e.label === "A").plan, /Drop 20% \| 1X15-20/);
});

import { targets } from "../src/prescription.ts";

test("optional sets, interval phases, and attached cues use the reviewed plan", () => {
  const {exercises, warnings} = parse("A1.) Press\n3-4X10/per @ slow\nB.) Row intervals\n30 sec @ hard\n60 sec @ easy\nX8 rounds", "2026-12-08");
  assert.deepEqual(warnings, []);
  assert.equal(exercises.length, 2);
  assert.deepEqual(targets(exercises[0]).map(t => [t.count, t.optional]), [["10", false], ["10", false], ["10", false], ["10", true]]);
  assert.deepEqual(targets(exercises[1]).map(t => [t.count, t.measure, t.cue]), [["30","sec","@ hard"],["60","sec","@ easy"]]);
  assert.equal(exercises[1].rounds, 8);
  exercises[0].plan = "3XMax effort @ quality";
  assert.equal(targets(exercises[0]).length, 3);
  assert.equal(targets(exercises[0])[0].description, "Max effort @ quality");
});

test("orphan instructions and unfinished drops surface during review", () => {
  const w = parse("Rest 2 min\nA.) Press\n3x8\nDrop 20%\nB.) 15-20 min @ Z2 of choice", "");
  assert.deepEqual(w.warnings, ["Rest 2 min","Drop 20%"]);
  assert.equal(w.exercises[1].plan, "15-20 min");
  assert.equal(w.exercises[1].name, "Z2 of choice");
});
