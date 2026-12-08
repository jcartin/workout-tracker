CREATE TABLE IF NOT EXISTS workout (
  owner_id text NOT NULL, workout_id text NOT NULL, revision integer NOT NULL,
  workout_date date NOT NULL, plan_text text NOT NULL,
  PRIMARY KEY (owner_id, workout_id)
);
CREATE TABLE IF NOT EXISTS workout_set (
  owner_id text NOT NULL, workout_id text NOT NULL, exercise_no integer NOT NULL, set_no integer NOT NULL,
  exercise_name text NOT NULL, amount text NOT NULL, measure text NOT NULL, weight text NOT NULL,
  weight_unit text NOT NULL, details text NOT NULL,
  PRIMARY KEY (owner_id, workout_id, exercise_no, set_no)
);
