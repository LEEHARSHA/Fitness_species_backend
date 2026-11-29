const calisthenicsReferenceProgram = require('./calisthenics-reference-program.json');
const {
  buildExerciseSafetyNotes,
  evaluateWorkoutSafety,
  isExerciseEligible,
} = require('./workout-safety.cjs');

function getCalisthenicsReferenceProgram() {
  return JSON.parse(JSON.stringify(calisthenicsReferenceProgram));
}

function reduceBeginnerReps(reps) {
  const value = String(reps);
  const repRange = value.match(/(\d+)–(\d+) reps/);
  if (repRange) {
    const lower = Math.max(1, Number(repRange[1]) - 2);
    const upper = Math.max(lower, Number(repRange[2]) - 2);
    return `${lower}–${upper} reps`;
  }
  const sideRange = value.match(/(\d+)–(\d+) reps each side/);
  if (sideRange) return `${sideRange[1]}–${sideRange[2]} reps each side`;
  const seconds = value.match(/(\d+)–(\d+) seconds/);
  if (seconds) {
    const lower = Math.max(10, Number(seconds[1]) - 5);
    const upper = Math.max(lower, Number(seconds[2]) - 5);
    return `${lower}–${upper} seconds`;
  }
  return value;
}

function equipmentAvailable(exercise, profile) {
  const equipment = exercise.equipment || [];
  const equipmentText = equipment.join(' ').toLowerCase();
  if (!/pull-up|bar|rings|dip|parallettes|platform|band/.test(equipmentText)) return true;
  const available = (profile.availableEquipment || []).map((value) => String(value).toLowerCase());
  if (available.length === 0) return false;
  if (/pull-up bar/.test(equipmentText)) return available.some((value) => /pull-up bar/.test(value));
  if (/rings/.test(equipmentText)) return available.some((value) => /rings/.test(value));
  if (/dip bars/.test(equipmentText)) return available.some((value) => /dip bars/.test(value));
  if (/parallettes/.test(equipmentText)) return available.some((value) => /parallettes/.test(value));
  if (/stable elevated platform|stable platform/.test(equipmentText)) return available.some((value) => /platform/.test(value));
  if (/resistance band/.test(equipmentText)) return available.some((value) => /band/.test(value));
  return true;
}

function toAssignedExercise(exercise, safety, beginner, lowEnergy) {
  const sourceSets = Number.parseInt(String(exercise.sets).match(/\d+/)?.[0] || '1', 10);
  const reduceVolume = beginner || lowEnergy;
  return {
    name: exercise.name,
    sets: String(reduceVolume ? 1 : sourceSets),
    reps: reduceVolume ? reduceBeginnerReps(exercise.reps) : exercise.reps,
    weight: '',
    rest: exercise.rest,
    tempo: '',
    notes: '',
    safetyNotes: buildExerciseSafetyNotes(exercise, safety),
    exerciseId: exercise.id,
    imageUrl: `api/workouts/exercise-images/${exercise.id}`,
    instructions: exercise.instructions || [],
    targetMuscles: exercise.targetMuscles || [],
    equipmentRequired: exercise.equipment || [],
    exerciseDifficulty: exercise.difficulty || 'Beginner',
    movementPattern: exercise.movementPattern || '',
    secondaryMuscles: exercise.secondaryMuscles || [],
    startingPosition: exercise.startingPosition || '',
    executionSteps: exercise.instructions || [],
    commonMistakes: exercise.commonMistakes || [],
    alternatives: exercise.easierVariations || [],
  };
}

function generateCalisthenicsWeeklyPlan(profile = {}, history = []) {
  const safety = evaluateWorkoutSafety(profile);
  if (safety.state !== 'ready') return { safety, plan: null };

  const experience = String(profile.trainingExperience || 'Beginner');
  const beginner = /beginner/i.test(experience);
  const lowEnergy = /^low/i.test(String(profile.energyLevel || ''));
  const requestedDays = Math.min(6, Math.max(1, Number(profile.trainingDays) || 3));
  const daysPerWeek = beginner ? Math.min(requestedDays, 3) : lowEnergy ? Math.min(requestedDays, 2) : requestedDays;
  const scheduledIndexes = daysPerWeek === 1 ? [0]
    : daysPerWeek === 2 ? [0, 3]
    : daysPerWeek === 3 ? [0, 2, 4]
    : daysPerWeek === 4 ? [0, 1, 3, 4]
    : daysPerWeek === 5 ? [0, 1, 2, 4, 5]
    : [0, 1, 2, 3, 4, 5];
  const scheduled = new Set(scheduledIndexes);

  const sessions = calisthenicsReferenceProgram.days.map((day, dayIndex) => {
    const restrictedExercises = day.exercises
      .filter((exercise) => !isExerciseEligible(exercise, safety.restrictions))
      .map((exercise) => ({
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        reason: 'Your recorded medical or injury restriction applies to this movement.',
      }));
    let eligible = day.exercises.filter((exercise) =>
      isExerciseEligible(exercise, safety.restrictions) &&
      equipmentAvailable(exercise, profile),
    );

    if (beginner) {
      eligible = eligible.filter((exercise) =>
        !/(handstand|l-sit|diamond|pike|chin-ups)/i.test(exercise.name),
      );
    }
    if (lowEnergy) eligible = eligible.slice(0, 3);
    const assigned = scheduled.has(dayIndex)
      ? eligible.slice(0, beginner ? 4 : 5).map((exercise) =>
        toAssignedExercise(exercise, safety, beginner, lowEnergy),
      )
      : [];
    return {
      name: `${day.day}: ${day.focus}`,
      split: day.theme,
      exercises: assigned,
      restrictedExercises,
      duration: assigned.length ? `${assigned.length * 5} min` : '0 min',
      calories: 0,
      difficulty: experience,
      notes: day.exercises.length === 0
        ? 'Rest Day. Optional comfortable walking or gentle mobility where appropriate.'
        : 'Personalized calisthenics session. Use only demonstrated ability and stop if symptoms occur.',
    };
  });

  return {
    safety,
    plan: { weekNumber: 1, sessions, generatedDate: Date.now() },
  };
}

module.exports = {
  generateCalisthenicsWeeklyPlan,
  getCalisthenicsReferenceProgram,
};
