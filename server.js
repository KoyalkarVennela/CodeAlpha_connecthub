require('dotenv').config();
const express = require('express'), mongoose = require('mongoose'), bcrypt = require('bcrypt'), jwt = require('jsonwebtoken');
const helmet = require('helmet'), rateLimit = require('express-rate-limit'), { Server } = require('socket.io');
const { JWT_SECRET, MONGO_URI, DEMO_PASSWORD, PORT = 5000 } = process.env;
if (!JWT_SECRET || !MONGO_URI) throw new Error('Set JWT_SECRET and MONGO_URI in .env');
const make = (name, shape) => mongoose.model(name, new mongoose.Schema(shape, { timestamps: true }));
const User = make('User', { name: { type: String, required: true, maxlength: 60 }, email: { type: String, required: true, unique: true, lowercase: true, match: /^\S+@\S+\.\S+$/ }, password: { type: String, required: true }, role: String });
const Task = make('Task', { title: { type: String, required: true, maxlength: 120 }, description: String, priority: { type: String, default: 'Medium' }, status: { type: String, enum: ['To Do', 'In Progress', 'Review', 'Completed'], default: 'To Do' } });
const Message = make('Message', { roomId: String, sender: String, content: { type: String, maxlength: 1000 } });

const app = express(), server = require('http').createServer(app), io = new Server(server);
app.use(helmet(), express.json());
const run = fn => (q, r) => fn(q).then(d => r.json(d ?? { ok: true })).catch(e => r.status(400).json({ error: e.code === 11000 ? 'That email is already registered' : e.message }));
const fail = m => { throw new Error(m); };
const session = u => ({ token: jwt.sign({ id: u.id, name: u.name }, JWT_SECRET, { expiresIn: '1d' }), name: u.name });
app.use('/api/auth', rateLimit({ windowMs: 9e5, limit: 50 }));
app.post('/api/auth/register', run(async ({ body: b }) => {
  if (String(b.password || '').length < 8) fail('Password needs at least 8 characters');
  return session(await User.create({ name: b.name, email: b.email, password: await bcrypt.hash(b.password, 12) }));
}));
app.post('/api/auth/login', run(async ({ body: b }) => {
  const u = await User.findOne({ email: String(b.email || '').toLowerCase() });
  if (!u || !await bcrypt.compare(String(b.password || ''), u.password)) fail('Wrong email or password');
  return session(u);
}));
app.use('/api', (q, r, next) => { try { jwt.verify((q.headers.authorization || '').slice(7), JWT_SECRET); next(); } catch { r.status(401).json({ error: 'Please log in again' }); } });
// One shared team workspace: every signed-in user sees the same task board
app.get('/api/tasks', run(() => Task.find().sort('createdAt')));
app.post('/api/tasks', run(async q => { await Task.create({ title: q.body.title }); io.emit('task-updated'); }));
app.put('/api/tasks/:id', run(async q => { await Task.findByIdAndUpdate(q.params.id, { status: String(q.body.status) }, { runValidators: true }); io.emit('task-updated'); }));
app.delete('/api/tasks/:id', run(async q => { await Task.findByIdAndDelete(q.params.id); io.emit('task-updated'); }));

io.use((s, next) => { try { s.data.name = jwt.verify(s.handshake.auth.token, JWT_SECRET).name; next(); } catch { next(new Error('auth')); } });
const boards = new Map();
io.on('connection', s => {
  const inRoom = () => s.data.room;
  s.on('join-room', async (room, ack) => {
    if (inRoom() || !/^[a-z0-9-]{6,40}$/.test(room) || typeof ack !== 'function') return;
    const peers = (await io.in(room).fetchSockets()).map(p => ({ id: p.id, name: p.data.name }));
    s.data.room = room; s.join(room);
    ack({ peers, board: boards.get(room) || [], messages: (await Message.find({ roomId: room }).sort('-createdAt').limit(50)).reverse() });
  });
  s.on('signal', async ({ to, description, candidate } = {}) => {
    if (!inRoom() || !(await io.in(inRoom()).fetchSockets()).some(p => p.id === to)) return;
    io.to(to).emit('signal', { from: s.id, name: s.data.name, description, candidate });
  });
  s.on('send-message', async text => {
    if (!inRoom() || typeof text !== 'string' || !text.trim()) return;
    io.to(inRoom()).emit('receive-message', await Message.create({ roomId: inRoom(), sender: s.data.name, content: text.slice(0, 1000) }));
  });
  s.on('whiteboard-update', line => {
    if (!inRoom()) return;
    if (!line) { boards.delete(inRoom()); return io.to(inRoom()).emit('whiteboard-update', null); }
    const list = boards.get(inRoom()) || []; if (list.length > 20000) return;
    list.push(line); boards.set(inRoom(), list); s.to(inRoom()).emit('whiteboard-update', line);
  });
  s.on('disconnect', () => inRoom() && s.to(inRoom()).emit('participant-left', s.id));
});

async function seed() {
  if (DEMO_PASSWORD && !await User.exists({ email: 'alex@demo.local' })) {
    const password = await bcrypt.hash(DEMO_PASSWORD, 12);
    await User.insertMany([['Alex Johnson', 'Team Lead'], ['Sarah Williams', 'UI/UX Designer'], ['Michael Brown', 'Backend Developer'], ['Emily Davis', 'Frontend Developer'], ['David Wilson', 'QA Tester']]
      .map(([name, role]) => ({ name, role, password, email: name.split(' ')[0].toLowerCase() + '@demo.local' })));
  }
  if (DEMO_PASSWORD && !await Task.exists({})) await Task.insertMany([
    ['Project Planning', 'Discuss project objectives and define the project scope.', 'High'],
    ['Team Introduction', 'Introduce all team members and assign responsibilities.'],
    ['UI/UX Design', 'Design the dashboard, meeting interface, and collaboration workspace.', 'High', 'In Progress'],
    ['Backend Development', 'Develop authentication, APIs, and database models.', 'High'],
    ['WebRTC Integration', 'Implement audio, video, and screen-sharing functionality.', 'High'],
    ['Real-Time Chat', 'Implement messaging using Socket.io.'],
    ['File Sharing', 'Implement file uploading, downloading, and permissions.'],
    ['Whiteboard Development', 'Implement collaborative drawing and real-time synchronization.'],
    ['Security Testing', 'Test authentication, authorization, and data security.', 'High'],
    ['Final Deployment', 'Test the complete application and deploy it.', 'High']
  ].map(([title, description, priority, status]) => ({ title: '[Demo] ' + title, description, priority, status })));
}
mongoose.connect(MONGO_URI).then(seed).then(() => server.listen(PORT, () => console.log('API on ' + PORT)));
