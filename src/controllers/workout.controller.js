const { getDb } = require('../config/mongodb');
const { getExerciseCatalog } = require('../workouts/exercise-library.cjs');
const { generateGymWeeklyPlan } = require('../workouts/gym-workout-program.cjs');
const { generateHomeWeeklyPlan } = require('../workouts/home-workout-program.cjs');
const { generateCalisthenicsWeeklyPlan } = require('../workouts/calisthenics-workout-program.cjs');
const { evaluateWorkoutSafety } = require('../workouts/workout-safety.cjs');

function createWorkoutControllers({ getDb: getDatabase = getDb } = {}) {
  function formatPlanResponse(doc) {
    if (!doc) return null;
    return {
      id: doc._id?.toString?.() || '',
      userId: doc.userId,
      version: doc.version,
      status: doc.status,
      environment: doc.environment || 'Gym',
      goal: doc.goal || '',
      experience: doc.experience || '',
      daysPerWeek: doc.daysPerWeek || 3,
      preferencesSnapshot: doc.preferencesSnapshot || {},
      workout: doc.workout || null,
      weeklyWorkout: doc.weeklyWorkout || null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt
    };
  }

  function profileSnapshotKey(profile = {}) {
    const list = (value) => (Array.isArray(value) ? [...value].map(String).sort() : []);
    return JSON.stringify({
      trainingEnvironment: profile.trainingEnvironment || '',
      fitnessGoal: profile.fitnessGoal || '',
      trainingExperience: profile.trainingExperience || profile.gymLiftingExperience || 'Beginner',
      trainingDays: profile.trainingDays || 3,
      energyLevel: profile.energyLevel || 'Medium',
      homePushupAbility: profile.homePushupAbility || '',
      healthConditions: list(profile.healthConditions),
      otherHealthCondition: profile.otherHealthCondition || '',
      healthConditionStatus: profile.healthConditionStatus || '',
      healthConditionRestrictions: profile.healthConditionRestrictions || '',
      healthConditionClearedToExercise: profile.healthConditionClearedToExercise || '',
      injuries: list(profile.injuries),
      otherInjury: profile.otherInjury || '',
      injuryStatus: profile.injuryStatus || '',
      injuryRestrictions: profile.injuryRestrictions || '',
      injuryClearedToExercise: profile.injuryClearedToExercise || '',
    });
  }

  function safetyResponse(safety) {
    return {
      success: false,
      code: safety.code,
      safetyStatus: safety.state,
      message: safety.message,
      requiredScreening: safety.requiredScreening || [],
    };
  }

  async function generateAndSavePlan(db, userId, firebaseProjectId, profile, envName) {
    const isHome = String(envName || '').toLowerCase().startsWith('home');
    const isCalisthenics = String(envName || '').toLowerCase() === 'calisthenics';
    const safety = evaluateWorkoutSafety(profile);
    if (safety.state !== 'ready') {
      return {
        error: {
          code: safety.code,
          message: safety.message,
          safety,
        },
      };
    }
    const history = await db.collection('workoutSessions')
      .find({ userId })
      .sort({ completedAt: -1 })
      .limit(100)
      .toArray();

    const generated = isCalisthenics
      ? generateCalisthenicsWeeklyPlan(profile, history)
      : isHome
        ? generateHomeWeeklyPlan(profile, history)
        : generateGymWeeklyPlan(profile, history, getExerciseCatalog('Gym'));

    if (!generated.plan || !generated.plan.sessions.some((session) => session.exercises?.length > 0)) {
      return {
        error: {
          code: generated.safety?.code || 'GENERATION_FAILED',
          message: generated.safety?.message || 'No suitable exercises matched the saved workout profile.',
        },
      };
    }

    const weeklyWorkout = generated.plan;
    const assignedDaysPerWeek = weeklyWorkout.sessions.filter(
      (session) => session.exercises?.length > 0,
    ).length;
    const todayIndex = (new Date().getUTCDay() + 6) % 7;
    const now = new Date();
    const envNormalized = isCalisthenics ? 'Calisthenics' : isHome ? 'Home Workout' : 'Gym';

    const current = await db.collection('workoutPlans').findOne({
      userId,
      environment: envNormalized,
      status: 'active',
    });

    const planData = {
      userId,
      firebaseProjectId,
      version: (current?.version || 0) + 1,
      status: 'active',
      environment: envNormalized,
      goal: profile.fitnessGoal || '',
      experience: profile.trainingExperience || profile.gymLiftingExperience || 'Beginner',
      daysPerWeek: assignedDaysPerWeek,
      preferencesSnapshot: profile,
      workout: weeklyWorkout.sessions[todayIndex],
      weeklyWorkout,
      updatedAt: now,
    };

    if (current) {
      await db.collection('workoutPlans').updateOne({ _id: current._id }, { $set: planData });
    } else {
      await db.collection('workoutPlans').insertOne({ ...planData, createdAt: now });
    }

    const saved = await db.collection('workoutPlans').findOne({
      userId,
      environment: envNormalized,
      status: 'active',
    });
    if (!saved) {
      return {
        error: {
          code: 'WORKOUT_PLAN_PERSISTENCE_FAILED',
          message: 'The generated workout plan could not be confirmed as saved.',
        },
      };
    }
    return { plan: saved };
  }

  const getActiveWorkout = async (req, res, next) => {
    try {
      const db = getDatabase();
      const userId = req.user.databaseUid || req.user.uid;
      const firebaseProjectId = req.user.firebaseProjectId;
      const profile = await db.collection('workoutProfiles').findOne({ userId });

      const envRaw = String(profile?.trainingEnvironment || '').trim();
      if (!profile || (!envRaw.toLowerCase().startsWith('home') && envRaw.toLowerCase() !== 'gym' && envRaw.toLowerCase() !== 'calisthenics')) {
        return res.status(409).json({
          success: false,
          code: 'ENVIRONMENT_WORKOUT_UNAVAILABLE',
          message: 'Select Gym, Home Workouts or Calisthenics to receive a personalized workout plan.',
        });
      }

      const envNormalized = envRaw.toLowerCase().startsWith('home')
        ? 'Home Workout'
        : envRaw.toLowerCase() === 'calisthenics'
          ? 'Calisthenics'
          : 'Gym';
      const safety = evaluateWorkoutSafety(profile);
      if (safety.state !== 'ready') {
        return res.status(200).json(safetyResponse(safety));
      }

      let activePlan = await db.collection('workoutPlans').findOne({
        userId,
        environment: envNormalized,
        status: 'active',
      });

      const planIsCurrent = activePlan
        && activePlan.weeklyWorkout?.sessions?.some((session) => session.exercises?.length > 0)
        && profileSnapshotKey(activePlan.preferencesSnapshot) === profileSnapshotKey(profile);
      if (!planIsCurrent) {
        const generated = await generateAndSavePlan(db, userId, firebaseProjectId, profile, envNormalized);
        if (generated.plan) {
          activePlan = generated.plan;
        } else if (generated.error) {
          return res.status(503).json({
            success: false,
            code: generated.error.code,
            safetyStatus: 'no_suitable_exercises',
            message: generated.error.message,
            requiredScreening: generated.error.safety?.requiredScreening || [],
          });
        }
      }

      return res.status(200).json({
        success: true,
        plan: formatPlanResponse(activePlan)
      });
    } catch (error) {
      next(error);
    }
  };

  const generateWorkoutPlan = async (req, res, next) => {
    try {
      const db = getDatabase();
      const userId = req.user.databaseUid || req.user.uid;
      const firebaseProjectId = req.user.firebaseProjectId;
      const profile = await db.collection('workoutProfiles').findOne({ userId });

      const envRaw = String(profile?.trainingEnvironment || '').trim();
      if (!profile || (!envRaw.toLowerCase().startsWith('home') && envRaw.toLowerCase() !== 'gym' && envRaw.toLowerCase() !== 'calisthenics')) {
        return res.status(409).json({
          success: false,
          code: 'ENVIRONMENT_WORKOUT_UNAVAILABLE',
          message: 'The workout program is not available for this environment.',
        });
      }

      const envNormalized = envRaw.toLowerCase().startsWith('home')
        ? 'Home Workout'
        : envRaw.toLowerCase() === 'calisthenics'
          ? 'Calisthenics'
          : 'Gym';
      const safety = evaluateWorkoutSafety(profile);
      if (safety.state !== 'ready') {
        return res.status(409).json(safetyResponse(safety));
      }

      const generated = await generateAndSavePlan(db, userId, firebaseProjectId, profile, envNormalized);
      if (generated.error) {
        return res.status(503).json({
          success: false,
          code: generated.error.code,
          message: generated.error.message,
        });
      }
      return res.status(200).json({ success: true, plan: formatPlanResponse(generated.plan) });
    } catch (error) {
      next(error);
    }
  };

  const getWorkoutHistory = async (req, res, next) => {
    try {
      const db = getDatabase();
      const userId = req.user.databaseUid || req.user.uid;

      const historyPlans = await db
        .collection('workoutPlans')
        .find({ userId })
        .sort({ version: -1 })
        .toArray();

      return res.status(200).json({
        success: true,
        count: historyPlans.length,
        plans: historyPlans.map(formatPlanResponse)
      });
    } catch (error) {
      next(error);
    }
  };

  return {
    getActiveWorkout,
    generateWorkoutPlan,
    getWorkoutHistory,
  };
}

module.exports = {
  ...createWorkoutControllers(),
  createWorkoutControllers,
};
