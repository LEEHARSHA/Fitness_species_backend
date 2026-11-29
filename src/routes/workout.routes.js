const express = require('express');
const { requireFirebaseAuth } = require('../middleware/auth.middleware');
const { createWorkoutControllers } = require('../controllers/workout.controller');
const {
  getExerciseAsset,
  getExerciseAvailability,
  getExerciseCatalog,
} = require('../workouts/exercise-library.cjs');
const { getGymReferenceProgram } = require('../workouts/gym-workout-program.cjs');
const { getHomeReferenceProgram } = require('../workouts/home-workout-program.cjs');
const { getCalisthenicsReferenceProgram } = require('../workouts/calisthenics-workout-program.cjs');
const calisthenicsReferenceProgram = require('../workouts/calisthenics-reference-program.json');
const { z } = require('zod');

const environments = z.enum(['Gym', 'Home Workout', 'Home Workouts', 'Home', 'Calisthenics']);
const goals = z.enum(['Bulking', 'Cutting', 'Recomposition', 'Body Recomposition', 'Being Fit']);
const energyLevels = z.enum(['High', 'Medium', 'Low']);

const healthConditions = z.array(z.string().trim().min(1).max(120)).max(50).optional();
const injuries = z.array(z.string().trim().min(1).max(120)).max(50).optional();

const workoutProfileSchema = z.object({
  trainingEnvironment: environments.optional(),
  fitnessGoal: goals.optional(),
  trainingExperience: z.string().trim().max(100).optional(),
  trainingDays: z.number().int().min(1).max(7).optional(),
  healthConditions,
  otherHealthCondition: z.string().trim().max(500).optional(),
  healthConditionStatus: z.string().trim().max(100).optional(),
  healthConditionRestrictions: z.string().trim().max(500).optional(),
  healthConditionClearedToExercise: z.string().trim().max(100).optional(),
  injuries,
  otherInjury: z.string().trim().max(500).optional(),
  injuryStatus: z.string().trim().max(100).optional(),
  injuryRestrictions: z.string().trim().max(500).optional(),
  injuryClearedToExercise: z.string().trim().max(100).optional(),
  availableEquipment: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  energyLevel: energyLevels.optional(),
  energyUpdateDate: z.string().optional(),
  onboardingLastCompletedStep: z.number().int().min(0).max(10).optional(),
  healthConsent: z.boolean().optional(),
  workoutProfileCompleted: z.boolean().optional(),
  calisthenicsPushupAbility: z.string().optional(),
  calisthenicsPullupAbility: z.string().optional(),
  calisthenicsLowerBodyAbility: z.string().optional(),
  preferredSessionDuration: z.string().optional(),
  calisthenicsSkillsInterested: z.array(z.string()).optional(),
  homePushupAbility: z.string().optional(),
  homeLowerBodyAbility: z.string().optional(),
  gymLiftingExperience: z.string().optional(),
  gymStrengthHistory: z.string().optional(),
  gymRecoveryStatus: z.string().optional(),
  lastUpdated: z.number().optional(),
  exerciseSafetyStatus: z.string().optional(),
  onboardingVersion: z.number().int().min(1).max(100).optional(),
  onboardingCompletedAt: z.union([z.string(), z.number(), z.date()]).optional(),
}).strict();

function normalizeEnvironment(value) {
  if (!value) return value;
  const str = String(value).trim();
  if (str.toLowerCase() === 'home workouts' || str.toLowerCase() === 'home') return 'Home Workout';
  if (str.toLowerCase() === 'gym') return 'Gym';
  if (str.toLowerCase() === 'calisthenics') return 'Calisthenics';
  return str;
}

function normalizeEnergyLevel(value) {
  if (!value) return value;
  const str = String(value).trim();
  if (str.toLowerCase().startsWith('high')) return 'High';
  if (str.toLowerCase().startsWith('medium') || str.toLowerCase().startsWith('med')) return 'Medium';
  if (str.toLowerCase().startsWith('low')) return 'Low';
  return str;
}

function buildWorkoutProfileUpdate(parsedProfile, reqUser, now) {
  const immutable = new Set([
    'userId',
    'firebaseUid',
    'firebaseProjectId',
    'createdAt',
    '_id',
  ]);
  const profileData = Object.fromEntries(
    Object.entries(parsedProfile).filter(([key]) => !immutable.has(key)),
  );
  if (!profileData.onboardingVersion) {
    profileData.onboardingVersion = 1;
  }
  profileData.updatedAt = now;

  return {
    $set: profileData,
    $setOnInsert: {
      userId: reqUser.databaseUid || reqUser.uid,
      firebaseUid: reqUser.uid,
      firebaseProjectId: reqUser.firebaseProjectId,
      createdAt: now,
    },
  };
}

function createWorkoutRoutes({
  authenticate = requireFirebaseAuth,
  getDb,
} = {}) {
  const router = express.Router();
  const controllers = createWorkoutControllers({ getDb });

  router.get('/reference-program', (req, res) => {
    const environment = String(req.query.environment || 'Gym').trim().toLowerCase();
    if (environment === 'gym') {
      return res.status(200).json({ success: true, program: getGymReferenceProgram() });
    }
    if (environment === 'home' || environment === 'home workout' || environment === 'home workouts') {
      return res.status(200).json({ success: true, program: getHomeReferenceProgram() });
    }
    if (environment === 'calisthenics') {
      return res.status(200).json({ success: true, program: getCalisthenicsReferenceProgram() });
    }
    return res.status(400).json({
      success: false,
      code: 'REFERENCE_PROGRAM_ENVIRONMENT_INVALID',
      message: 'Choose Gym, Home Workouts or Calisthenics for the reference program.',
    });
  });

  router.get('/profile', authenticate, async (req, res, next) => {
    try {
      const userId = req.user.databaseUid || req.user.uid;
      const profile = await getDb().collection('workoutProfiles').findOne({
        userId,
        firebaseProjectId: req.user.firebaseProjectId,
      });
      res.status(200).json({
        success: true,
        profile: profile ? {
          ...profile,
          _id: undefined,
          userId: undefined,
        } : null,
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/profile', authenticate, async (req, res, next) => {
    const correlationId = req.correlationId || req.headers['x-correlation-id'] || `req-${Date.now()}`;
    try {
      const requestProfile = { ...req.body };
      if (requestProfile.energyLevel) {
        requestProfile.energyLevel = normalizeEnergyLevel(requestProfile.energyLevel);
      }
      const parsed = workoutProfileSchema.safeParse(requestProfile);
      if (!parsed.success) {
        console.warn(`[${correlationId}] PATCH /api/workouts/profile validation failed:`, parsed.error.issues);
        res.status(400).json({
          success: false,
          code: 'WORKOUT_PROFILE_INVALID',
          message: 'Workout profile data is invalid.',
          details: parsed.error.issues,
        });
        return;
      }
      const userId = req.user.databaseUid || req.user.uid;
      const now = new Date();

      const profileData = { ...parsed.data };
      if (profileData.trainingEnvironment) {
        profileData.trainingEnvironment = normalizeEnvironment(profileData.trainingEnvironment);
      }
      if (profileData.energyLevel) {
        profileData.energyLevel = normalizeEnergyLevel(profileData.energyLevel);
      }

      const update = buildWorkoutProfileUpdate(profileData, req.user, now);

      await getDb().collection('workoutProfiles').updateOne(
        { userId, firebaseProjectId: req.user.firebaseProjectId },
        update,
        { upsert: true },
      );

      const profile = await getDb().collection('workoutProfiles').findOne({
        userId,
        firebaseProjectId: req.user.firebaseProjectId,
      });
      if (!profile) {
        res.status(500).json({
          success: false,
          code: 'WORKOUT_PROFILE_PERSISTENCE_FAILED',
          correlationId,
          message: 'Workout profile persistence could not be confirmed.',
        });
        return;
      }
      res.status(200).json({
        success: true,
        profile: profile ? { ...profile, _id: undefined, userId: undefined } : null,
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/energy', authenticate, async (req, res, next) => {
    const requestBody = { ...req.body };
    if (requestBody.energyLevel) {
      requestBody.energyLevel = normalizeEnergyLevel(requestBody.energyLevel);
    }
    const parsed = z.object({
      energyLevel: energyLevels,
      energyUpdateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).strict().safeParse(requestBody);

    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Energy level is invalid.' });
      return;
    }

    try {
      const userId = req.user.databaseUid || req.user.uid;
      const energyLevel = parsed.data.energyLevel;
      const energyUpdateDate = parsed.data.energyUpdateDate || new Date().toISOString().split('T')[0];

      await getDb().collection('workoutProfiles').updateOne(
        { userId, firebaseProjectId: req.user.firebaseProjectId },
        {
          $set: {
            energyLevel,
            energyUpdateDate,
            updatedAt: new Date(),
          },
        },
        { upsert: true },
      );
      res.status(200).json({ success: true, energyLevel, energyUpdateDate });
    } catch (error) {
      next(error);
    }
  });

  router.get('/exercise-images/:assetId', (req, res) => {
    if (!/^[a-z0-9-]{1,100}$/.test(req.params.assetId)) {
      res.status(404).json({ success: false, code: 'EXERCISE_IMAGE_UNAVAILABLE' });
      return;
    }
    const assetPath = getExerciseAsset(req.params.assetId);
    if (!assetPath) {
      res.status(404).json({ success: false, code: 'EXERCISE_IMAGE_UNAVAILABLE' });
      return;
    }
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=604800, immutable').sendFile(assetPath);
  });

  router.get('/exercises', authenticate, (req, res) => {
    const environment = normalizeEnvironment(req.query.environment);
    if (environment === 'Calisthenics') {
      const exercises = calisthenicsReferenceProgram.days.flatMap((day) => day.exercises);
      res.status(200).json({
        success: true,
        count: exercises.length,
        sourceCount: 30,
        available: true,
        imageFilesPresent: 0,
        exercises: exercises.map((exercise) => ({
          id: exercise.id,
          name: exercise.name,
          environments: ['Calisthenics'],
          dayNumber: calisthenicsReferenceProgram.days.findIndex((day) =>
            day.exercises.some((item) => item.id === exercise.id),
          ) + 1,
          targetMuscles: exercise.targetMuscles,
          secondaryMuscles: exercise.secondaryMuscles,
          equipmentRequired: exercise.equipment,
          difficulty: exercise.difficulty,
          imageUrl: null,
          imageAvailable: false,
          startingPosition: exercise.startingPosition,
          executionSteps: exercise.instructions,
          commonMistakes: exercise.commonMistakes,
          safetyNotes: exercise.safetyNotes,
          alternatives: exercise.easierVariations,
          gymProgramming: [{
            category: 'Calisthenics',
            sets: Number.parseInt(exercise.sets, 10) || 1,
            reps: exercise.reps,
            rest: exercise.rest,
          }],
        })),
        unavailableExercises: [],
        message: null,
      });
      return;
    }
    if (environment !== 'Gym' && environment !== 'Home Workout') {
      res.status(200).json({
        success: true,
        count: 0,
        sourceCount: 0,
        available: false,
        exercises: [],
        message: 'Gym exercises are only available for the Gym environment.',
      });
      return;
    }

    const availability = getExerciseAvailability();
    const exercises = getExerciseCatalog(environment);
    res.status(200).json({
      success: true,
      count: exercises.length,
      sourceCount: availability.sourceCount,
      available: exercises.length > 0,
      imageFilesPresent: availability.imageFilesPresent,
      exercises,
      unavailableExercises: availability.unavailableExercises,
      message: exercises.length > 0 ? null : 'Gym exercise information is incomplete.',
    });
  });

  router.get('/active', authenticate, controllers.getActiveWorkout);
  router.post('/generate', authenticate, controllers.generateWorkoutPlan);

  router.get('/history', authenticate, controllers.getWorkoutHistory);

  return router;
}

module.exports = { createWorkoutRoutes, buildWorkoutProfileUpdate };
