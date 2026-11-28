const homeReferenceProgram = require('./home-reference-program.json');
const {
  buildExerciseSafetyNotes,
  evaluateWorkoutSafety,
  isExerciseEligible,
} = require('./workout-safety.cjs');

const trainingDayIndexes = {
  1: [0],
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 4],
  5: [0, 1, 2, 4, 5],
  6: [0, 1, 2, 3, 4, 5],
};

function getHomeReferenceProgram() {
  return JSON.parse(JSON.stringify(homeReferenceProgram));
}

function reduceBeginnerReps(reps) {
  const value = String(reps);
  const repRange = value.match(/(\d+)[–-](\d+)\s*reps/i);
  if (repRange) {
    const lower = Math.max(1, Number(repRange[1]) - 2);
    const upper = Math.max(lower, Number(repRange[2]) - 2);
    return `${lower}–${upper} reps`;
  }
  const secondsRange = value.match(/(\d+)[–-](\d+)\s*seconds/i);
  if (secondsRange) {
    const lower = Math.max(10, Number(secondsRange[1]) - 5);
    const upper = Math.max(lower, Number(secondsRange[2]) - 5);
    return `${lower}–${upper} seconds`;
  }
  const eachSide = value.match(/(\d+)\s*reps each side/i);
  if (eachSide) return `${Math.max(1, Number(eachSide[1]) - 2)} reps each side`;
  const fixedReps = value.match(/(\d+)\s*reps/i);
  if (fixedReps) return `${Math.max(1, Number(fixedReps[1]) - 2)} reps`;
  const seconds = value.match(/(\d+)\s*seconds/i);
  if (seconds) return `${Math.max(15, Number(seconds[1]) - 15)} seconds`;
  return value;
}

function hasDemonstratedStandardPushUps(history = []) {
  return history.some((session) =>
    (Array.isArray(session.exercises) ? session.exercises : []).some((exercise) =>
      /standard push-ups/i.test(String(exercise.exerciseName || exercise.name || ''))
      && Number(exercise.completedSets || 0) >= 2
      && Number.parseInt(exercise.reps, 10) >= 8,
    ),
  );
}

function pushUpAlternative(profile, history) {
  const ability = String(profile.homePushupAbility || '').toLowerCase();
  if (/15|30|standard|intermediate/.test(ability) || hasDemonstratedStandardPushUps(history)) {
    return 'push-up';
  }
  if (/5|knee|8|10|14/.test(ability)) return 'knee-push-up';
  return 'wall-push-up';
}

function restrictionReason(exercise, restrictions) {
  const matching = (Array.isArray(exercise.restrictionTags) ? exercise.restrictionTags : [])
    .filter((tag) => restrictions.includes(tag));
  if (matching.length === 0) return '';
  const labels = matching.map((tag) => tag.replace(/_/g, ' ')).join(', ');
  return `Your recorded ${labels} restriction applies to this movement.`;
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
    categories: [],
  };
}

function generateHomeWeeklyPlan(profile = {}, history = []) {
  const safety = evaluateWorkoutSafety(profile);
  if (safety.state !== 'ready') return { safety, plan: null };

  const experience = String(profile.trainingExperience || 'Beginner');
  const beginner = /beginner/i.test(experience);
  const lowEnergy = /^low/i.test(String(profile.energyLevel || ''));
  const requestedDays = Math.min(6, Math.max(1, Number(profile.trainingDays) || 3));
  const daysPerWeek = Math.min(requestedDays, beginner ? 3 : 6, lowEnergy ? 2 : 6);
  const scheduledDays = new Set(trainingDayIndexes[daysPerWeek]);
  const allExercises = homeReferenceProgram.days.flatMap((day) => day.exercises);
  const preferredPushUpId = pushUpAlternative(profile, history);
  const sessions = homeReferenceProgram.days.map((day, dayIndex) => {
    const restrictedExercises = day.exercises
      .filter((exercise) => !isExerciseEligible(exercise, safety.restrictions))
      .map((exercise) => ({
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        reason: restrictionReason(exercise, safety.restrictions),
      }));

    let eligible = day.exercises.filter((exercise) =>
      isExerciseEligible(exercise, safety.restrictions),
    );
    if (beginner) {
      const pushUpIndex = eligible.findIndex((exercise) => /push-ups/i.test(exercise.name));
      if (pushUpIndex >= 0) {
        const selectedPushUp = allExercises.find((exercise) =>
          exercise.id === preferredPushUpId
          && isExerciseEligible(exercise, safety.restrictions),
        );
        eligible = eligible.filter((exercise) => !/push-ups/i.test(exercise.name));
        if (selectedPushUp) eligible.splice(pushUpIndex, 0, selectedPushUp);
      }
    }

    const maxExercises = lowEnergy ? 2 : beginner ? 3 : Number.MAX_SAFE_INTEGER;
    const assigned = scheduledDays.has(dayIndex)
      ? eligible.slice(0, maxExercises).map((exercise) =>
        toAssignedExercise(exercise, safety, beginner, lowEnergy),
      )
      : [];
    const isRestDay = day.exercises.length === 0;
    return {
      name: `${day.day}: ${day.focus}`,
      split: day.theme,
      exercises: assigned,
      restrictedExercises,
      duration: assigned.length > 0 ? `${Math.max(10, assigned.length * 5)} min` : '0 min',
      calories: 0,
      difficulty: experience,
      notes: isRestDay
        ? 'Rest Day. Optional comfortable walking and gentle mobility when appropriate.'
        : 'Personalized bodyweight session. Adjust or stop if symptoms occur.',
    };
  });

  return {
    safety,
    plan: {
      weekNumber: 1,
      sessions,
      generatedDate: Date.now(),
    },
  };
}

module.exports = {
  generateHomeWeeklyPlan,
  getHomeReferenceProgram,
};
