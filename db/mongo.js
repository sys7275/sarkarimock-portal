const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(path.join(__dirname, '..', '.env'));
  } catch {
    // Ignore missing .env file
  }
}

const DATA_DIR = path.join(__dirname, '..', 'data');

const userSchema = new mongoose.Schema({
  _id: String,
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  provider: { type: String, default: 'local' },
  googleSub: { type: String, default: null },
  passwordHash: { type: String, default: null },
  createdAt: { type: String, required: true }
}, { _id: false });

const questionSchema = new mongoose.Schema({
  _id: String,
  exam: { type: String, required: true, index: true },
  subExam: { type: String, required: true, index: true },
  setNo: { type: Number, required: true, default: 1, index: true },
  order: { type: Number, required: true, default: 0, index: true },
  language: { type: String, default: 'hi' },
  question: { type: String, required: true },
  options: { type: [String], required: true },
  correctIndex: { type: Number, required: true },
  marks: { type: Number, default: 1 },
  negativeMarks: { type: Number, default: 0.25 },
  explanation: { type: String, default: '' },
  createdAt: { type: String, required: true },
  updatedAt: { type: String }
}, { _id: false });

questionSchema.index({ exam: 1, subExam: 1, setNo: 1, order: 1 });

const chartRangeSchema = new mongoose.Schema({
  _id: String,
  exam: { type: String, required: true },
  subExam: { type: String, required: true },
  setNo: { type: Number, default: null },
  fromQ: { type: Number, required: true },
  toQ: { type: Number, required: true },
  imageUrl: { type: String, required: true },
  caption: { type: String, default: '' },
  createdAt: { type: String, required: true }
}, { _id: false });

const attemptSchema = new mongoose.Schema({
  _id: String,
  userId: { type: String, default: null, index: true },
  exam: String,
  subExam: String,
  setNo: Number,
  date: String,
  score: Number,
  maxScore: Number,
  scorePct: Number,
  accuracy: Number,
  correct: Number,
  incorrect: Number,
  skipped: Number,
  timeTakenSec: Number,
  timeStr: String,
  submittedAt: { type: String, required: true, index: true }
}, { _id: false });

const User = mongoose.model('User', userSchema);
const Question = mongoose.model('Question', questionSchema);
const ChartRange = mongoose.model('ChartRange', chartRangeSchema);
const Attempt = mongoose.model('Attempt', attemptSchema);

function readJsonArray(fileName) {
  const filePath = path.join(DATA_DIR, fileName);
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

async function migrateJsonIfEmpty() {
  if (await Question.countDocuments() === 0) {
    const rows = readJsonArray('questions.json');
    if (rows.length) {
      await Question.insertMany(rows.map(q => ({ ...q, _id: q.id })), { ordered: false }).catch(() => {});
    }
  }

  if (await User.countDocuments() === 0) {
    const rows = readJsonArray('users.json');
    if (rows.length) {
      await User.insertMany(rows.map(u => ({
        ...u,
        _id: u.id,
        email: String(u.email).toLowerCase()
      })), { ordered: false }).catch(() => {});
    }
  }

  if (await ChartRange.countDocuments() === 0) {
    const rows = readJsonArray('chart-ranges.json');
    if (rows.length) {
      await ChartRange.insertMany(rows.map(r => ({ ...r, _id: r.id })), { ordered: false }).catch(() => {});
    }
  }

  if (await Attempt.countDocuments() === 0) {
    const rows = readJsonArray('attempts.json');
    if (rows.length) {
      await Attempt.insertMany(rows.map(a => ({ ...a, _id: a.id })), { ordered: false }).catch(() => {});
    }
  }
}

async function connectMongo() {
  const uri = (process.env.MONGODB_URI || '').trim();
  if (!uri) {
    throw new Error('MONGODB_URI is missing in .env');
  }
  const dbName = (process.env.MONGODB_DB_NAME || 'sarkari_mock_pro').trim();

  await mongoose.connect(uri, { dbName });
  await Promise.all([
    User.syncIndexes(),
    Question.syncIndexes(),
    ChartRange.syncIndexes(),
    Attempt.syncIndexes()
  ]);
  await migrateJsonIfEmpty();
  console.log(`Connected to MongoDB (${dbName})`);
}

module.exports = { connectMongo, User, Question, ChartRange, Attempt };