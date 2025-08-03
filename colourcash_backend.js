// === ColourCash Backend (Node.js + Express + MongoDB + Socket.IO) ===

import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { Server } from 'socket.io';
import http from 'http';

dotenv.config();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*'
  }
});

app.use(cors());
app.use(express.json());

// === MongoDB Connection ===
mongoose.connect(process.env.MONGO_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true
}).then(() => console.log('✅ MongoDB Connected'));

// === Schemas ===
const UserSchema = new mongoose.Schema({
  phone: String,
  password: String,
  wallet: { type: Number, default: 0 },
  role: { type: String, default: 'user' }
});
const User = mongoose.model('User', UserSchema);

const BetSchema = new mongoose.Schema({
  userId: mongoose.Schema.Types.ObjectId,
  round: Number,
  number: Number,
  color: String,
  amount: Number,
});
const Bet = mongoose.model('Bet', BetSchema);

const WithdrawSchema = new mongoose.Schema({
  userId: mongoose.Schema.Types.ObjectId,
  phone: String,
  amount: Number,
  status: { type: String, default: 'pending' },
});
const Withdrawal = mongoose.model('Withdrawal', WithdrawSchema);

const ResultSchema = new mongoose.Schema({
  round: Number,
  number: Number,
});
const Result = mongoose.model('Result', ResultSchema);

// === Middleware ===
const verifyToken = (req, res, next) => {
  const token = req.headers['authorization'];
  if (!token) return res.status(403).json({ message: 'No token' });
  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ message: 'Invalid token' });
    req.user = decoded;
    next();
  });
};

// === Auth Routes ===
app.post('/admin/signup', async (req, res) => {
  const { phone, password } = req.body;
  const exists = await User.findOne({ phone });
  if (exists) return res.status(400).json({ message: 'Admin already exists' });
  const admin = await User.create({ phone, password, role: 'admin' });
  res.json(admin);
});

app.post('/admin/login', async (req, res) => {
  const { phone, password } = req.body;
  const admin = await User.findOne({ phone, password, role: 'admin' });
  if (!admin) return res.status(401).json({ message: 'Invalid credentials' });
  const token = jwt.sign({ id: admin._id, role: 'admin' }, process.env.JWT_SECRET);
  res.json({ token });
});

// === Result Setting Route ===
app.post('/admin/set-result', verifyToken, async (req, res) => {
  const { round, resultNumber } = req.body;
  await Result.create({ round, number: resultNumber });

  const color = resultNumber % 2 === 0 ? 'green' : 'red';
  const isViolet = resultNumber === 0 || resultNumber === 5;

  const bets = await Bet.find({ round });
  for (const bet of bets) {
    let win = false;
    if (bet.number === resultNumber) {
      win = true;
      await User.findByIdAndUpdate(bet.userId, { $inc: { wallet: bet.amount * 9 } });
    } else if (bet.color === color) {
      win = true;
      await User.findByIdAndUpdate(bet.userId, { $inc: { wallet: bet.amount * 2 } });
    } else if (isViolet && bet.color === 'violet') {
      win = true;
      await User.findByIdAndUpdate(bet.userId, { $inc: { wallet: bet.amount * 4.5 } });
    }
  }

  io.emit('round-end', { round, resultNumber, color });
  res.json({ message: 'Result set and winnings distributed' });
});

// === Withdrawal ===
app.post('/wallet/request-withdraw', verifyToken, async (req, res) => {
  const { amount } = req.body;
  const user = await User.findById(req.user.id);
  if (user.wallet < amount) return res.status(400).json({ message: 'Insufficient funds' });
  await Withdrawal.create({ userId: user._id, phone: user.phone, amount });
  res.json({ message: 'Withdrawal requested' });
});

app.get('/admin/withdrawals', verifyToken, async (req, res) => {
  const withdrawals = await Withdrawal.find();
  res.json(withdrawals);
});

app.post('/admin/withdrawals/approve', verifyToken, async (req, res) => {
  const { id } = req.body;
  const withdrawal = await Withdrawal.findById(id);
  if (!withdrawal || withdrawal.status !== 'pending') return res.status(404).json({ message: 'Not found or already processed' });
  await Withdrawal.findByIdAndUpdate(id, { status: 'approved' });
  await User.findByIdAndUpdate(withdrawal.userId, { $inc: { wallet: -withdrawal.amount } });
  res.json({ message: 'Withdrawal approved' });
});

// === Timer-based Rounds ===
let currentRound = Math.floor(Date.now() / 60000);
setInterval(() => {
  const now = Math.floor(Date.now() / 1000);
  const timeLeft = 60 - (now % 60);
  io.emit('timer', { round: currentRound, timeLeft });
  if (timeLeft === 60) {
    currentRound++;
  }
}, 1000);

// === User Info API ===
app.get('/admin/users', verifyToken, async (req, res) => {
  const users = await User.find({}, 'phone wallet');
  res.json(users);
});

// === Server Start ===
const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log(`🚀 Server running on ${PORT}`));
