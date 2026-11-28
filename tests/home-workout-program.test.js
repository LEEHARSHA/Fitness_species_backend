import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createRequire } from 'node:module';
import { createApp } from '../src/app.js';

const require = createRequire(import.meta.url);
const {
  generateHomeWeeklyPlan,
  getHomeReferenceProgram,
} = require('../src/workouts/home-workout-program.cjs');

const expectedEntries = [
  ['Wall Push-ups', '2 sets', '10–12 reps'],
  ['Knee Push-ups', '2 sets', '8–10 reps'],
  ['Standard Push-ups', '2 sets', '8–12 reps'],
  ['Close-Grip Push-ups', '2 sets', '6–10 reps'],
  ['Bodyweight Squats', '2 sets', '12–15 reps'],
  ['Reverse Lunges', '2 sets', '8–10 reps each side'],
  ['Glute Bridges', '2 sets', '12–15 reps'],
  ['Standing Calf Raises', '2 sets', '15–20 reps'],
  ['Dead Bug', '2 sets', '8 reps each side'],
  ['Bird Dog', '2 sets', '8 reps each side'],
  ['Plank', '2 sets', '15–30 seconds'],
  ['Cat-Cow', '2 sets', '8–10 reps'],
  ['Prone Y Raise', '2 sets', '8–12 reps'],
  ['Prone T Raise', '2 sets', '8–12 reps'],
  ['Reverse Snow Angels', '2 sets', '10–12 reps'],
  ['Shoulder Taps', '2 sets', '8–10 reps each side'],
  ['Bodyweight Squats', '2 sets', '12–15 reps'],
  ['Standard Push-ups', '2 sets', '8–12 reps'],
  ['Glute Bridges', '2 sets', '12–15 reps'],
  ['Standing Calf Raises', '2 sets', '15 reps'],
  ['Bird Dog', '2 sets', '8 reps each side'],
  ['Marching in Place', '3 rounds', '45 seconds'],
  ['Shadow Boxing', '3 rounds', '30 seconds'],
  ['Standing Side Steps', '3 rounds', '30 seconds'],
  ['Low-Impact Step Jacks', '3 rounds', '30 seconds'],
];

test('Home reference inventory has the exact 25 scheduled entries and canonical repeated IDs', () => {
  const program = getHomeReferenceProgram();
  assert.deepEqual(program.days.map(({ day }) => day), [
    'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  ]);
  assert.deepEqual(program.days.map(({ exercises }) => exercises.length), [4, 4, 4, 4, 5, 4, 0]);
  const entries = program.days.flatMap(({ exercises }) =>
    exercises.map(({ id, name, sets, reps }) => ({ id, name, sets, reps })),
  );
  assert.deepEqual(entries.map(({ name, sets, reps }) => [name, sets, reps]), expectedEntries);
  const idsByName = new Map();
  for (const { id, name } of entries) {
    if (idsByName.has(name)) assert.equal(id, idsByName.get(name));
    else idsByName.set(name, id);
  }
  assert.match(program.notes.join(' '), /do not fully replace resistance-based pulling/i);
});

test('personalized Home sessions cap beginner frequency and select one push-up progression', () => {
  const generated = generateHomeWeeklyPlan({
    trainingExperience: 'Beginner',
    trainingDays: 6,
    fitnessGoal: 'Being Fit',
    energyLevel: 'Medium',
    healthConditions: [],
    injuries: [],
  });
  assert.equal(generated.safety.state, 'ready');
  assert.deepEqual(
    generated.plan.sessions.map(({ exercises }) => exercises.length > 0),
    [true, false, true, false, true, false, false],
  );
  assert.deepEqual(
    generated.plan.sessions[0].exercises.map(({ name }) => name),
    ['Wall Push-ups'],
  );
  assert.ok(generated.plan.sessions.filter(({ exercises }) => exercises.length > 0)
    .every(({ exercises }) => exercises.length <= 3));
  assert.ok(generated.plan.sessions.flatMap(({ exercises }) => exercises)
    .every(({ weight }) => weight === ''));
});

test('Home personalized sessions apply recorded joint restrictions without hiding reference entries', () => {
  const generated = generateHomeWeeklyPlan({
    trainingExperience: 'Intermediate',
    trainingDays: 6,
    energyLevel: 'Medium',
    healthConditions: ['Knee Pain'],
    healthConditionStatus: 'Stable',
    healthConditionRestrictions: 'Avoid squats and lunges',
    injuries: [],
  });
  const tuesday = generated.plan.sessions[1];
  assert.ok(!tuesday.exercises.some(({ name }) => ['Bodyweight Squats', 'Reverse Lunges'].includes(name)));
  assert.deepEqual(
    tuesday.restrictedExercises.map(({ exerciseName }) => exerciseName),
    ['Bodyweight Squats', 'Reverse Lunges'],
  );
  assert.match(tuesday.restrictedExercises[0].reason, /knee restriction/i);
  assert.equal(getHomeReferenceProgram().days[1].exercises.length, 4);
});

test('reference endpoint serves the Home inventory independently of authentication', async () => {
  const response = await request(createApp()).get('/api/workouts/reference-program?environment=Home%20Workouts');
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.deepEqual(response.body.program.days.map(({ exercises }) => exercises.length), [4, 4, 4, 4, 5, 4, 0]);
});
