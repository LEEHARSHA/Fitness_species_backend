const { MongoClient, ServerApiVersion } = require('mongodb');

let client;
let db;
let connectedDbName;
let connectionState = 'disconnected';
let connectionPromise;

const requiredCollections = [
  'sellerProfiles',
  'products',
  'communityOrganizers',
  'communityEvents',
  'communityRegistrations',
  'communityModerationLogs',
  'doctorApplications',
  'doctorPortalOrganizations',
  'doctorPortalDoctors',
  'doctorPortalStaff',
  'doctorPortalDepartments',
  'doctorPortalAppointments',
  'doctorPortalConsultations',
  'doctorPortalNotifications',
  'doctorPortalDailyCapacity',
  'doctorPortalAuditLogs',
  'notifications',
  'productOrders',
  'payments',
  'paymentWebhookEvents',
  'userSubscriptions',
  'workoutSessions',
  'workoutProfiles',
];
const requiredIndexes = {
  users: [
    { firebaseProjectId: 1, firebaseUid: 1 },
  ],
  sellers: [
    { firebaseUid: 1 },
  ],
  sellerProfiles: [
    { firebaseUid: 1 },
  ],
  products: [
    { sellerId: 1, status: 1, createdAt: -1 },
    { sellerUid: 1, status: 1, createdAt: -1 },
    { sellerId: 1, createdAt: -1 },
    { status: 1, createdAt: -1 },
    { status: 1, category: 1, createdAt: -1 },
    { sku: 1 },
  ],
  productOrders: [
    { firebaseProjectId: 1, firebaseUid: 1, createdAt: -1 },
    { firebaseProjectId: 1, firebaseUid: 1, requestId: 1 },
    { firebaseProjectId: 1, firebaseUid: 1, checkoutFingerprint: 1 },
  ],
  payments: [
    { firebaseProjectId: 1, firebaseUid: 1, createdAt: -1 },
    { razorpayOrderId: 1 },
    { firebaseProjectId: 1, firebaseUid: 1, purpose: 1, requestId: 1 },
  ],
  paymentWebhookEvents: [
    { eventId: 1 },
  ],
  userSubscriptions: [
    { purchaseTokenHash: 1 },
    { firebaseProjectId: 1, firebaseUid: 1, expiresAt: -1 },
  ],
  workoutPlans: [
    { userId: 1, status: 1 },
    { userId: 1, version: -1 },
  ],
  workoutSessions: [
    { userId: 1, completedAt: -1 },
    { userId: 1, sessionId: 1 },
  ],
  workoutProfiles: [
    { firebaseProjectId: 1, userId: 1 },
    { firebaseProjectId: 1, firebaseUid: 1 },
  ],
  dietPlans: [
    { userId: 1, status: 1 },
    { userId: 1, version: -1 },
  ],
  progress: [
    { userId: 1, date: -1 },
  ],
  bmiHistory: [
    { userId: 1, calculatedAt: -1 },
  ],
  waterLogs: [
    { userId: 1, date: 1 },
  ],
  communityOrganizers: [
    { firebaseUid: 1 },
    { status: 1, submittedAt: 1 },
  ],
  communityEvents: [
    { organizerUid: 1, status: 1, startAt: 1 },
    { status: 1, startAt: 1 },
    { status: 1, category: 1, startAt: 1 },
    { city: 1, startAt: 1 },
    { postalCode: 1, startAt: 1 },
    { location: '2dsphere' },
  ],
  communityRegistrations: [
    { eventId: 1, participantProjectId: 1, participantUid: 1 },
    { eventId: 1, status: 1 },
    { participantUid: 1, status: 1 },
  ],
  communityModerationLogs: [
    { subjectType: 1, subjectId: 1, reviewedAt: -1 },
    { reviewedBy: 1, reviewedAt: -1 },
  ],
  doctorApplications: [
    { firebaseProjectId: 1, firebaseUid: 1 },
    { status: 1, submittedAt: 1 },
    { status: 1, citySearch: 1, fullName: 1 },
    { status: 1, primarySpecialtySearch: 1, fullName: 1 },
    { status: 1, additionalSpecialtiesSearch: 1, fullName: 1 },
  ],
  doctorPortalOrganizations: [
    { adminFirebaseProjectId: 1, adminFirebaseUid: 1 },
    { verificationStatus: 1, createdAt: 1 },
    { verificationStatus: 1, citySearch: 1 },
  ],
  doctorPortalDoctors: [
    { organizationId: 1, fullName: 1 },
    { organizationId: 1, departmentId: 1, isActive: 1 },
    { emailSearch: 1, organizationId: 1 },
    { assignedFirebaseProjectId: 1, assignedFirebaseUid: 1 },
    { verificationStatus: 1, organizationId: 1 },
  ],
  doctorPortalStaff: [
    { organizationId: 1, emailSearch: 1 },
    { firebaseProjectId: 1, firebaseUid: 1, isActive: 1 },
  ],
  doctorPortalDepartments: [
    { organizationId: 1, nameSearch: 1 },
    { organizationId: 1, isActive: 1 },
  ],
  doctorPortalAppointments: [
    { doctorId: 1, slotKeys: 1 },
    { organizationId: 1, appointmentDate: 1, status: 1 },
    { doctorId: 1, appointmentDate: 1, status: 1 },
    { patientFirebaseProjectId: 1, patientFirebaseUid: 1, createdAt: -1 },
  ],
  doctorPortalConsultations: [
    { appointmentId: 1 },
    { doctorId: 1, updatedAt: -1 },
  ],
  doctorPortalNotifications: [
    { eventKey: 1 },
    { recipientFirebaseProjectId: 1, recipientFirebaseUid: 1, createdAt: -1 },
  ],
  notifications: [
    { firebaseProjectId: 1, firebaseUid: 1, createdAt: -1 },
    { firebaseProjectId: 1, firebaseUid: 1, eventKey: 1 },
  ],
  doctorPortalDailyCapacity: [
    { doctorId: 1, appointmentDate: 1 },
  ],
  doctorPortalAuditLogs: [
    { appointmentId: 1, createdAt: -1 },
    { actorFirebaseProjectId: 1, actorFirebaseUid: 1, createdAt: -1 },
  ],
};

async function ensureCollections(database, collectionNames = requiredCollections) {
  const existing = new Set(
    (await database.listCollections({}, { nameOnly: true }).toArray())
      .map(({ name }) => name),
  );
  for (const name of collectionNames) {
    if (existing.has(name)) continue;
    try {
      await database.createCollection(name);
      existing.add(name);
    } catch (error) {
      if (error.code !== 48 && error.codeName !== 'NamespaceExists') throw error;
    }
  }
}

async function ensureIndexes(database) {
  let existingUserIndexes = [];
  try {
    existingUserIndexes = await database.collection('users').listIndexes().toArray();
  } catch (error) {
    if (error.code !== 26 && error.codeName !== 'NamespaceNotFound') throw error;
  }
  for (const index of existingUserIndexes) {
    if (
      index.unique
      && index.key?.firebaseUid === 1
      && Object.keys(index.key).length === 1
    ) {
      await database.collection('users').dropIndex(index.name);
    }
  }

  const registrations = database.collection('communityRegistrations');
  const existingRegistrationIndexes = await registrations.listIndexes().toArray();
  for (const index of existingRegistrationIndexes) {
    if (
      index.unique
      && index.key?.eventId === 1
      && index.key?.participantUid === 1
      && Object.keys(index.key).length === 2
    ) {
      await registrations.dropIndex(index.name);
    }
  }

  const indexOperations = Object.entries(requiredIndexes).flatMap(([collectionName, indexes]) => (
    indexes.map((keys) => database.collection(collectionName).createIndex(keys, {
      ...(collectionName === 'doctorPortalDoctors'
        && keys.assignedFirebaseProjectId && keys.assignedFirebaseUid
        ? { sparse: true }
        : {}),
      ...(collectionName === 'userSubscriptions' && keys.purchaseTokenHash
        ? { unique: true, sparse: true }
        : {}),
      ...(collectionName === 'payments' && keys.razorpayOrderId
        ? { unique: true, sparse: true }
        : {}),
      ...(collectionName === 'payments'
        && keys.firebaseProjectId && keys.firebaseUid && keys.purpose && keys.requestId
        ? { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } }
        : {}),
      ...(collectionName === 'productOrders'
        && keys.firebaseProjectId && keys.firebaseUid && keys.requestId
        ? { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } }
        : {}),
      ...(collectionName === 'productOrders'
        && keys.firebaseProjectId && keys.firebaseUid && keys.checkoutFingerprint
        ? {
          unique: true,
          partialFilterExpression: {
            checkoutFingerprint: { $type: 'string' },
            paymentStatus: 'pending',
          },
        }
        : {}),
      ...(collectionName === 'paymentWebhookEvents' && keys.eventId
        ? { unique: true }
        : {}),
      ...(collectionName === 'users' || collectionName === 'sellers'
        || (collectionName === 'sellerProfiles' && keys.firebaseUid)
        || (collectionName === 'communityOrganizers' && keys.firebaseUid)
        || (collectionName === 'doctorApplications'
          && keys.firebaseProjectId && keys.firebaseUid)
        || (collectionName === 'communityRegistrations'
          && keys.eventId && keys.participantProjectId && keys.participantUid)
        || (collectionName === 'waterLogs' && keys.userId && keys.date)
        || (collectionName === 'workoutSessions' && keys.userId && keys.sessionId)
        || (collectionName === 'doctorPortalOrganizations'
          && keys.adminFirebaseProjectId && keys.adminFirebaseUid)
        || (collectionName === 'doctorPortalDepartments'
          && keys.organizationId && keys.nameSearch)
        || (collectionName === 'doctorPortalStaff'
          && keys.organizationId && keys.emailSearch)
        || (collectionName === 'doctorPortalDoctors'
          && keys.assignedFirebaseProjectId && keys.assignedFirebaseUid)
        || (collectionName === 'doctorPortalAppointments' && keys.doctorId && keys.slotKeys)
        || (collectionName === 'doctorPortalConsultations' && keys.appointmentId)
        || (collectionName === 'doctorPortalNotifications' && keys.eventKey)
        || (collectionName === 'notifications'
          && keys.firebaseProjectId && keys.firebaseUid && keys.eventKey)
        ? { unique: true }
        : {}),
      ...(collectionName === 'notifications' && keys.eventKey
        ? { partialFilterExpression: { eventKey: { $type: 'string' } } }
        : {}),
    }))
  ));
  await Promise.all(indexOperations);
}

function getMongoConfig() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME;
  if (!uri) {
    throw new Error('MONGODB_URI is not configured.');
  }
  if (!dbName) {
    throw new Error('MONGODB_DB_NAME is not configured.');
  }
  if (dbName !== 'fitness_species') {
    throw new Error('MONGODB_DB_NAME must be set to fitness_species.');
  }
  return { uri, dbName };
}

async function connectDB() {
  if (connectionState === 'connected' && db) return db;
  if (connectionPromise) return connectionPromise;

  connectionPromise = (async () => {
    let config;
    try {
      config = getMongoConfig();
    } catch (error) {
      connectionState = 'disconnected';
      throw error;
    }

    try {
      if (!client) {
        client = new MongoClient(config.uri, {
          serverApi: {
            version: ServerApiVersion.v1,
            strict: true,
            deprecationErrors: true,
          },
          serverSelectionTimeoutMS: 10000,
        });
        client.on('close', () => {
          connectionState = 'disconnected';
        });
        client.on('topologyClosed', () => {
          connectionState = 'disconnected';
        });
        client.on('serverHeartbeatFailed', () => {
          connectionState = 'disconnected';
        });
        client.on('serverHeartbeatSucceeded', () => {
          if (db) connectionState = 'connected';
        });
      }

      await client.connect();
      const database = client.db(config.dbName);
      await database.command({ ping: 1 });
      db = database;
      connectedDbName = config.dbName;
      connectionState = 'connected';
      return db;
    } catch (error) {
      connectionState = 'disconnected';
      const failedClient = client;
      client = undefined;
      db = undefined;
      connectedDbName = undefined;
      if (failedClient) {
        try {
          await failedClient.close();
        } catch {
          // Preserve the sanitized connection error.
        }
      }
      throw new Error('MongoDB connection or ping failed. Check the URI, Atlas network access, and database credentials.');
    }
  })();

  try {
    return await connectionPromise;
  } finally {
    connectionPromise = undefined;
  }
}

function getDb() {
  if (!db || connectionState !== 'connected') {
    throw new Error('MongoDB is not connected.');
  }
  return db;
}

async function checkDB() {
  if (!db || !client) {
    throw new Error('MongoDB is not connected.');
  }
  try {
    await db.command({ ping: 1 });
    connectionState = 'connected';
  } catch {
    connectionState = 'disconnected';
    throw new Error('MongoDB health check failed.');
  }
}

async function initializeDB() {
  if (!db || connectionState !== 'connected') {
    throw new Error('MongoDB is not connected.');
  }
  try {
    await ensureCollections(db);
    await ensureIndexes(db);
  } catch {
    throw new Error('MongoDB index initialization failed. Check database permissions and existing index definitions.');
  }
}

function getDbStatus() {
  return connectionState;
}

function getDbName() {
  return connectedDbName || process.env.MONGODB_DB_NAME || null;
}

async function closeDB() {
  const currentClient = client;
  client = undefined;
  db = undefined;
  connectedDbName = undefined;
  connectionState = 'disconnected';
  connectionPromise = undefined;
  if (currentClient) await currentClient.close();
}

module.exports = {
  connectDB,
  checkDB,
  initializeDB,
  getDb,
  getDbStatus,
  getDbName,
  ensureCollections,
  ensureIndexes,
  requiredCollections,
  requiredIndexes,
  closeDB,
};
