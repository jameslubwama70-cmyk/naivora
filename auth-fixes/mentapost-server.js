const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();

try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (_) {}

const PORT = Number(process.env.PORT || 3001);
const SECRET_KEY = process.env.JWT_SECRET;
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

if (!SECRET_KEY || SECRET_KEY.length < 32) {
  throw new Error('JWT_SECRET is missing or too short. Check your private .env file.');
}

const uploadDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

app.use(cors({
  origin(origin, callback) {
    // Same-origin requests need no CORS header. Cross-origin browser clients
    // must be listed in ALLOWED_ORIGINS.
    callback(null, !origin || allowedOrigins.includes(origin));
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(uploadDir));

const db = new DatabaseSync(path.join(__dirname, 'mentapost.db'));
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password TEXT,
    bio TEXT DEFAULT '',
    avatar_url TEXT
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    content TEXT,
    media_url TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    post_id INTEGER,
    UNIQUE(user_id, post_id),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(post_id) REFERENCES posts(id)
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    post_id INTEGER,
    content TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(post_id) REFERENCES posts(id)
  );

  CREATE TABLE IF NOT EXISTS follows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    follower_id INTEGER,
    following_id INTEGER,
    UNIQUE(follower_id, following_id),
    FOREIGN KEY(follower_id) REFERENCES users(id),
    FOREIGN KEY(following_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER,
    receiver_id INTEGER,
    content TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(sender_id) REFERENCES users(id),
    FOREIGN KEY(receiver_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    actor_id INTEGER,
    type TEXT,
    post_id INTEGER,
    is_read INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(actor_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS post_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  viewer_id INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(post_id, viewer_id),
  FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY(viewer_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_post_views_post ON post_views(post_id);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at);
  CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id);
  CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);
  CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id);
`);

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('users', 'bio', "TEXT DEFAULT ''");
ensureColumn('users', 'avatar_url', 'TEXT');
ensureColumn('posts', 'media_url', 'TEXT');

function createNotification(userId, actorId, type, postId = null) {
  if (!userId || !actorId || Number(userId) === Number(actorId)) return;
  db.prepare(
    'INSERT INTO notifications (user_id, actor_id, type, post_id) VALUES (?, ?, ?, ?)'
  ).run(userId, actorId, type, postId);
}

function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({ error: 'Please log in first' });
  }

  try {
    const payload = jwt.verify(match[1], SECRET_KEY, { issuer: 'mentapost' });
    if (!Number.isInteger(payload.id) || typeof payload.username !== 'string') {
      return res.status(401).json({ error: 'Your session is invalid or expired. Please log in again.' });
    }
    req.user = payload;
    next();
  } catch (_) {
    return res.status(401).json({ error: 'Your session is invalid or expired. Please log in again.' });
  }
}

function optionalAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);

  if (match) {
    try {
      const payload = jwt.verify(match[1], SECRET_KEY, { issuer: 'mentapost' });
      if (Number.isInteger(payload.id) && typeof payload.username === 'string') {
        req.user = payload;
      }
    } catch (_) {}
  }

  next();
}

// Limit repeated sign-in failures per client IP. This small in-memory limiter
// avoids another dependency; entries expire after 15 minutes and reset on restart.
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

function loginRateLimit(req, res, next) {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  let entry = loginAttempts.get(key);

  if (!entry || now - entry.startedAt >= LOGIN_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    loginAttempts.set(key, entry);
  }

  if (loginAttempts.size > 10000) {
    for (const [ip, attempt] of loginAttempts) {
      if (now - attempt.startedAt >= LOGIN_WINDOW_MS) loginAttempts.delete(ip);
    }
  }

  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    const retryAfter = Math.ceil((LOGIN_WINDOW_MS - (now - entry.startedAt)) / 1000);
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({ error: 'Too many sign-in attempts. Please try again later.' });
  }

  req.loginAttemptKey = key;
  next();
}

function recordLoginFailure(req) {
  const key = req.loginAttemptKey;
  const entry = key && loginAttempts.get(key);
  if (entry) entry.count += 1;
}

const allowedTypes = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes[ext] !== file.mimetype) {
      return cb(new Error('Unsupported image or video file type'));
    }
    cb(null, true);
  }
});

function postQuery(where = '', order = 'DESC') {
  return `
    SELECT
      p.id, p.user_id, p.content, p.media_url, p.created_at,
      u.username, u.avatar_url,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
      EXISTS(
        SELECT 1 FROM likes l
        WHERE l.post_id = p.id AND l.user_id = ?
      ) AS is_liked,
      EXISTS(
        SELECT 1 FROM follows f
        WHERE f.follower_id = ? AND f.following_id = p.user_id
      ) AS is_following
    FROM posts p
    JOIN users u ON u.id = p.user_id
    ${where}
    ORDER BY p.created_at ${order}, p.id ${order}
    LIMIT ? OFFSET ?
  `;
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'MentaPost', database: 'connected' });
});

// Register
app.post('/api/register', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!/^[a-zA-Z0-9_.]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: 'Username must be 3–24 characters and use letters, numbers, dots or underscores.'
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be 8–128 characters.' });
    }

    const hashed = await bcrypt.hash(password, 12);
    const result = db.prepare(
      'INSERT INTO users (username, password) VALUES (?, ?)'
    ).run(username, hashed);

    res.status(201).json({
      id: Number(result.lastInsertRowid),
      username
    });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'That username is already taken.' });
    }
    console.error('Registration error:', err.message);
    res.status(500).json({ error: 'Could not create account.' });
  }
});

// Login
app.post('/api/login', loginRateLimit, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);

    if (!user || !(await bcrypt.compare(password, user.password))) {
      recordLoginFailure(req);
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    loginAttempts.delete(req.loginAttemptKey);

    const token = jwt.sign(
      { id: user.id, username: user.username },
      SECRET_KEY,
      { expiresIn: '7d', issuer: 'mentapost' }
    );

    res.json({
      token,
      username: user.username,
      userId: user.id
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Login failed.' });
  }
});

// Trending hashtags
app.get('/api/trending', (req, res) => {
  const rows = db.prepare(
    'SELECT content FROM posts ORDER BY id DESC LIMIT 200'
  ).all();

  const counts = {};
  for (const row of rows) {
    const matches = (row.content || '').match(/#[a-zA-Z0-9_]+/g) || [];
    for (const tag of new Set(matches.map(t => t.slice(1).toLowerCase()))) {
      counts[tag] = (counts[tag] || 0) + 1;
    }
  }

  res.json(
    Object.entries(counts)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
  );
});

// Get posts
app.get('/api/posts', optionalAuth, (req, res) => {
  try {
    const userId = req.user ? req.user.id : 0;
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 30));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    let where = '';

    if (req.query.feed === 'following') {
      if (!req.user) {
        return res.status(401).json({ error: 'Log in to view your following feed.' });
      }
      where = 'WHERE p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)';
      const posts = db.prepare(postQuery(where)).all(
        userId, userId, userId, limit, offset
      );
      return res.json(posts);
    }

    const posts = db.prepare(postQuery()).all(
      userId, userId, limit, offset
    );
    res.json(posts);
  } catch (err) {
    console.error('Feed error:', err.message);
    res.status(500).json({ error: 'Could not load posts.' });
  }
});

// Create post
app.post('/api/posts', authenticate, upload.single('media'), (req, res) => {
  try {
    const content = String(req.body.content || '').trim();
    const mediaUrl = req.file ? '/uploads/' + req.file.filename : null;

    if (!content && !mediaUrl) {
      return res.status(400).json({ error: 'Write something or attach media.' });
    }

    if (content.length > 5000) {
      return res.status(400).json({ error: 'Post is too long.' });
    }

    const result = db.prepare(
      'INSERT INTO posts (user_id, content, media_url) VALUES (?, ?, ?)'
    ).run(req.user.id, content, mediaUrl);

    const post = db.prepare(postQuery('WHERE p.id = ?')).get(
      req.user.id, req.user.id, Number(result.lastInsertRowid), 1, 0
    );

    res.status(201).json(post);
  } catch (err) {
    console.error('Create post error:', err.message);
    res.status(500).json({ error: 'Could not create post.' });
  }
});


// Count one profile-post view per signed-in viewer.
app.post('/api/posts/:id/view', authenticate, (req, res) => {
  try {
    const postId = Number(req.params.id);
    if (!Number.isSafeInteger(postId) || postId < 1) {
      return res.status(400).json({ error: "Invalid post." });
    }
    const post = db.prepare("SELECT id, user_id FROM posts WHERE id = ?").get(postId);
    if (!post) return res.status(404).json({ error: "Post not found." });

    if (Number(post.user_id) !== Number(req.user.id)) {
      db.prepare("INSERT OR IGNORE INTO post_views (post_id, viewer_id) VALUES (?, ?)").run(postId, req.user.id);
    }
    const views = db.prepare("SELECT COUNT(*) AS n FROM post_views WHERE post_id = ?").get(postId).n;
    res.json({ views });
  } catch (err) {
    console.error("Post view error:", err.message);
    res.status(500).json({ error: "Could not record view." });
  }
});

// Toggle like
app.post('/api/posts/:id/like', authenticate, (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isSafeInteger(postId) || postId < 1) {
    return res.status(400).json({ error: 'Invalid post ID.' });
  }

  const post = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const existing = db.prepare(
    'SELECT id FROM likes WHERE user_id = ? AND post_id = ?'
  ).get(req.user.id, postId);

  if (existing) {
    db.prepare('DELETE FROM likes WHERE user_id = ? AND post_id = ?')
      .run(req.user.id, postId);
  } else {
    const inserted = db.prepare('INSERT OR IGNORE INTO likes (user_id, post_id) VALUES (?, ?)')
      .run(req.user.id, postId);
    if (inserted.changes === 1) {
      createNotification(post.user_id, req.user.id, 'like', postId);
    }
  }

  const likeCount = db.prepare(
    'SELECT COUNT(*) AS n FROM likes WHERE post_id = ?'
  ).get(postId).n;
  const liked = !!db.prepare(
    'SELECT id FROM likes WHERE user_id = ? AND post_id = ?'
  ).get(req.user.id, postId);

  res.json({ liked, like_count: likeCount });
});

// Toggle follow
app.post('/api/users/:id/follow', authenticate, (req, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isSafeInteger(targetId) || targetId < 1 || targetId === req.user.id) {
    return res.status(400).json({ error: 'Invalid account to follow.' });
  }

  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
  if (!target) return res.status(404).json({ error: 'User not found.' });

  const existing = db.prepare(
    'SELECT id FROM follows WHERE follower_id = ? AND following_id = ?'
  ).get(req.user.id, targetId);

  if (existing) {
    db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?')
      .run(req.user.id, targetId);
  } else {
    const inserted = db.prepare('INSERT OR IGNORE INTO follows (follower_id, following_id) VALUES (?, ?)')
      .run(req.user.id, targetId);
    if (inserted.changes === 1) createNotification(targetId, req.user.id, 'follow');
  }

  const following = !!db.prepare(
    'SELECT id FROM follows WHERE follower_id = ? AND following_id = ?'
  ).get(req.user.id, targetId);
  res.json({ following });
});

// Get comments
app.get('/api/posts/:id/comments', (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const comments = db.prepare(`
    SELECT c.id, c.post_id, c.user_id, c.content, c.created_at,
           u.username, u.avatar_url
    FROM comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.post_id = ?
    ORDER BY c.id ASC
    LIMIT 100
  `).all(postId);

  res.json(comments);
});

// Add comment
app.post('/api/posts/:id/comments', authenticate, (req, res) => {
  const postId = Number(req.params.id);
  const content = String(req.body.content || '').trim();

  if (!content || content.length > 2000) {
    return res.status(400).json({ error: 'Comment must contain 1–2000 characters.' });
  }

  const post = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const result = db.prepare(
    'INSERT INTO comments (user_id, post_id, content) VALUES (?, ?, ?)'
  ).run(req.user.id, postId, content);

  createNotification(post.user_id, req.user.id, 'comment', postId);

  const comment = db.prepare(`
    SELECT c.id, c.post_id, c.user_id, c.content, c.created_at,
           u.username, u.avatar_url
    FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.id = ?
  `).get(Number(result.lastInsertRowid));

  res.status(201).json(comment);
});

// User profile and posts
app.get('/api/users/:username', optionalAuth, (req, res) => {
  const user = db.prepare(
    'SELECT id, username, bio, avatar_url FROM users WHERE username = ?'
  ).get(String(req.params.username).toLowerCase());

  if (!user) return res.status(404).json({ error: 'User not found.' });

  const followerCount = db.prepare(
    'SELECT COUNT(*) AS n FROM follows WHERE following_id = ?'
  ).get(user.id).n;

  const followingCount = db.prepare(
    'SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?'
  ).get(user.id).n;

  const currentId = req.user ? req.user.id : 0;
  const isFollowing = !!db.prepare(
    'SELECT id FROM follows WHERE follower_id = ? AND following_id = ?'
  ).get(currentId, user.id);

  const posts = db.prepare(postQuery('WHERE p.user_id = ?')).all(
    currentId, currentId, user.id, 50, 0
  );
  const videoCount = db.prepare(`
    SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND (
      LOWER(media_url) LIKE '%.mp4' OR LOWER(media_url) LIKE '%.mp4?%'
      OR LOWER(media_url) LIKE '%.webm' OR LOWER(media_url) LIKE '%.webm?%'
      OR LOWER(media_url) LIKE '%.mov' OR LOWER(media_url) LIKE '%.mov?%'
    )
  `).get(user.id).n;
  const viewCount = db.prepare(`
    SELECT COUNT(*) AS n FROM post_views v
    JOIN posts p ON p.id = v.post_id WHERE p.user_id = ?
  `).get(user.id).n;
  const messageCount = currentId === user.id
    ? db.prepare("SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? OR receiver_id = ?").get(user.id, user.id).n
    : null;

  res.json({
    ...user,
    follower_count: followerCount,
    following_count: followingCount,
    video_count: videoCount,
    view_count: viewCount,
    message_count: messageCount,
    is_following: isFollowing,
    posts
  });
});

// Update own profile
app.put('/api/profile', authenticate, upload.single('avatar'), (req, res) => {
  const existing = db.prepare(
    'SELECT bio, avatar_url FROM users WHERE id = ?'
  ).get(req.user.id);

  if (!existing) return res.status(404).json({ error: 'User not found.' });

  const bio = req.body.bio === undefined
    ? existing.bio
    : String(req.body.bio).trim();

  if (bio.length > 300) {
    return res.status(400).json({ error: 'Bio must be 300 characters or fewer.' });
  }

  const avatar = req.file ? '/uploads/' + req.file.filename : existing.avatar_url;

  db.prepare('UPDATE users SET bio = ?, avatar_url = ? WHERE id = ?')
    .run(bio, avatar, req.user.id);

  res.json({
    success: true,
    username: req.user.username,
    bio,
    avatar_url: avatar
  });
});

// Search users and posts
app.get('/api/search', optionalAuth, (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json({ users: [], posts: [] });

  const pattern = '%' + q + '%';
  const currentId = req.user ? req.user.id : 0;

  const users = db.prepare(`
    SELECT id, username, bio, avatar_url,
      (SELECT COUNT(*) FROM follows f WHERE f.following_id = users.id) AS follower_count,
      EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = users.id) AS is_following
    FROM users
    WHERE username LIKE ? OR bio LIKE ?
    LIMIT 15
  `).all(currentId, pattern, pattern);

  const posts = db.prepare(postQuery(
    'WHERE p.content LIKE ? OR u.username LIKE ?'
  )).all(currentId, currentId, pattern, pattern, 30, 0);

  res.json({ users, posts });
});

// Notifications
app.get('/api/notifications', authenticate, (req, res) => {
  const notifications = db.prepare(`
    SELECT n.id, n.type, n.post_id, n.is_read, n.created_at,
           u.username AS actor_username, u.avatar_url AS actor_avatar,
           p.content AS post_preview
    FROM notifications n
    JOIN users u ON u.id = n.actor_id
    LEFT JOIN posts p ON p.id = n.post_id
    WHERE n.user_id = ?
    ORDER BY n.id DESC
    LIMIT 40
  `).all(req.user.id);

  const unread = db.prepare(
    'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0'
  ).get(req.user.id).n;

  res.json({ unread_count: unread, notifications });
});

app.post('/api/notifications/read', authenticate, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?')
    .run(req.user.id);
  res.json({ success: true });
});

// Messages: list conversations
app.get('/api/messages', authenticate, (req, res) => {
  const messages = db.prepare(`
    SELECT m.id, m.sender_id, m.receiver_id, m.content, m.created_at,
           s.username AS sender_username, r.username AS receiver_username,
           s.avatar_url AS sender_avatar, r.avatar_url AS receiver_avatar
    FROM messages m
    JOIN users s ON s.id = m.sender_id
    JOIN users r ON r.id = m.receiver_id
    WHERE m.sender_id = ? OR m.receiver_id = ?
    ORDER BY m.id DESC
    LIMIT 100
  `).all(req.user.id, req.user.id);

  res.json(messages);
});

// Send message
app.post('/api/messages', authenticate, (req, res) => {
  const receiverId = Number(req.body.receiver_id);
  const content = String(req.body.content || '').trim();

  if (!Number.isSafeInteger(receiverId) || receiverId < 1 ||
      receiverId === req.user.id || !content || content.length > 2000) {
    return res.status(400).json({ error: 'Invalid message or recipient.' });
  }

  const receiver = db.prepare('SELECT id FROM users WHERE id = ?').get(receiverId);
  if (!receiver) return res.status(404).json({ error: 'Recipient not found.' });

  const result = db.prepare(
    'INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)'
  ).run(req.user.id, receiverId, content);

  res.status(201).json({
    id: Number(result.lastInsertRowid),
    sender_id: req.user.id,
    receiver_id: receiverId,
    content
  });
});

// Static homepage
app.use(express.static(path.join(__dirname, 'public')));

app.get("/api/pexels/discover", (req, res) => {
  const terms = ["funny animals","funny cats","funny dogs","silly puppies","playful kittens","funny pets","goofy animals","funny birds","cute animal reactions","monkey funny moments","funny goats","funny cows","clumsy dogs","cats playing","dogs playing","pet bloopers","animal fails","funny wildlife","funny farm animals","comedy moments","physical comedy","slapstick comedy","harmless pranks","funny reactions","people laughing","silly dancing","dance bloopers","funny sports moments","comedy skits","funny everyday moments","unexpected funny moments","funny family moments","funny cooking moments","kitchen bloopers","funny classroom moments","funny office moments","funny friends","silly challenges","funny magic tricks","funny costume moments","cartoon comedy","puppy reactions","cat reactions","dog zoomies","funny baby animals","goofy faces","harmless surprises","funny nature moments","comedy performances","lighthearted bloopers"];
  res.json({ provider: "Pexels", account: "Logical-X", notice: "Search links only. Check each clip and its licence before use.", items: terms.map(term => ({ term, search_url: "https://www.pexels.com/search/videos/" + encodeURIComponent(term) + "/" })) });
});


app.get("/api/wikimedia/discover", async (req, res) => {
  const term = String(req.query.q || "funny").trim().slice(0, 80) || "funny";
  const headers = {
    "User-Agent": "MentaPost/1.0 (Wikimedia Commons media discovery)"
  };

  try {
    const u = new URL("https://commons.wikimedia.org/w/api.php");
    u.search = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: "filetype:video " + term,
      gsrlimit: "50",
      prop: "imageinfo",
      iiprop: "url|mime|extmetadata|size|duration",
      iiurlwidth: "480",
      format: "json",
      formatversion: "2"
    });

    const response = await fetch(u, {
      headers,
      signal: AbortSignal.timeout(25000)
    });

    if (!response.ok) throw new Error("Wikimedia HTTP " + response.status);

    const data = await response.json();
    const clean = v => String(v || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();

    const items = (data.query?.pages || []).map(page => {
      const info = page.imageinfo?.[0];
      if (!info || !String(info.mime || "").startsWith("video/")) return null;

      const meta = info.extmetadata || {};
      return {
        title: String(page.title || "").replace(/^File:/, ""),
        video_url: info.url,
        thumbnail_url: info.thumburl || null,
        mime_type: info.mime,
        width: info.width || 0,
        height: info.height || 0,
        file_size: info.size || 0,
        duration: info.duration || 0,
        creator: clean(meta.Artist?.value || meta.Credit?.value || "Unknown"),
        license: clean(meta.LicenseShortName?.value || "Check file page"),
        license_url: meta.LicenseUrl?.value || null,
        file_page: info.descriptionurl || (
          "https://commons.wikimedia.org/wiki/" +
          encodeURIComponent(String(page.title || "").replace(/ /g, "_"))
        )
      };
    }).filter(Boolean)
      .filter(v => v.file_size > 0 && v.file_size <= 25 * 1024 * 1024)
      .filter(v => v.duration > 0 && v.duration <= 90)
      .sort((a, b) => a.file_size - b.file_size);

    res.json({
      provider: "Wikimedia Commons",
      query: term,
      account: "Logical-X",
      notice: "Verify each file's licence and attribution before publishing.",
      items
    });
  } catch (e) {
    console.error("Wikimedia discovery:", e.message);
    res.status(502).json({
      error: "Wikimedia Commons is temporarily unavailable. Try again."
    });
  }
});

db.exec(`
 CREATE TABLE IF NOT EXISTS video_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_library_id INTEGER NOT NULL REFERENCES video_library(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );
 CREATE INDEX IF NOT EXISTS idx_video_comments_video
 ON video_comments(video_library_id, id);
`);

app.get("/api/video-library/:id/comments", (req,res)=>{
 try{
  const videoId=Number(req.params.id);
  if(!Number.isSafeInteger(videoId)||videoId<1)
   return res.status(400).json({error:"Invalid video ID."});
  const video=db.prepare("SELECT id FROM video_library WHERE id=? AND approval_status='approved'").get(videoId);
  if(!video) return res.status(404).json({error:"Video not found."});
  const items=db.prepare(`
   SELECT c.id,c.video_library_id,c.content,c.created_at,
          u.id AS user_id,u.username,u.avatar_url
   FROM video_comments c JOIN users u ON u.id=c.user_id
   WHERE c.video_library_id=?
   ORDER BY c.id ASC LIMIT 100
  `).all(videoId);
  res.json({ok:true,count:items.length,items});
 }catch(e){
  console.error("Video comments read:",e);
  res.status(500).json({error:"Could not load video comments."});
 }
});

app.post("/api/video-library/:id/comments",authenticate,(req,res)=>{
 try{
  const videoId=Number(req.params.id);
  const content=String(req.body?.content||"").trim();
  if(!Number.isSafeInteger(videoId)||videoId<1)
   return res.status(400).json({error:"Invalid video ID."});
  if(!content||content.length>2000)
   return res.status(400).json({error:"Comment must be 1–2000 characters."});
  const video=db.prepare("SELECT id FROM video_library WHERE id=? AND approval_status='approved'").get(videoId);
  if(!video) return res.status(404).json({error:"Video not found."});
  const user=db.prepare("SELECT id,username,avatar_url FROM users WHERE id=?").get(req.user.id);
  if(!user) return res.status(401).json({error:"Please log in again."});
  const result=db.prepare(
   "INSERT INTO video_comments(video_library_id,user_id,content) VALUES(?,?,?)"
  ).run(videoId,user.id,content);
  const comment=db.prepare(`
   SELECT c.id,c.video_library_id,c.content,c.created_at,
          u.id AS user_id,u.username,u.avatar_url
   FROM video_comments c JOIN users u ON u.id=c.user_id
   WHERE c.id=?
  `).get(Number(result.lastInsertRowid));
  res.status(201).json({ok:true,comment});
 }catch(e){
  console.error("Video comment post:",e);
  res.status(500).json({error:"Could not save your comment."});
 }
});

app.get("/api/video-library",(req,res)=>{
 try{
  const rows=db.prepare("SELECT * FROM video_library WHERE approval_status='approved' ORDER BY created_at DESC LIMIT 100").all();
  res.json({provider:"MentaPost Library",items:rows.map(v=>({
   id:v.id,
   comment_count:db.prepare("SELECT COUNT(*) AS count FROM video_comments WHERE video_library_id=?").get(v.id).count,
   title:v.title,
   video_url:v.video_url,
   thumbnail_url:v.thumbnail_url,
   mime_type:v.mime_type,
   width:v.width,
   height:v.height,
   creator:v.creator,
   license:v.license,
   license_url:v.license_url,
   file_page:v.source_page
  }))});
 }catch(e){
  res.status(500).json({error:"Could not load video library."});
 }
});

function authenticateLibraryImporter(req, res, next) {
 const expected = process.env.MENTAPOST_IMPORT_TOKEN || '';
 const supplied = req.get('x-mentapost-import-token') || '';
 if (expected.length < 32) {
  return res.status(503).json({error:"Video library imports are not configured."});
 }
 const expectedBytes = Buffer.from(expected);
 const suppliedBytes = Buffer.from(supplied);
 if (expectedBytes.length !== suppliedBytes.length || !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) {
  return res.status(401).json({error:"A valid library import token is required."});
 }
 next();
}

app.post("/api/video-library/import",authenticateLibraryImporter,(req,res)=>{
 try{
  const incoming=Array.isArray(req.body?.items)?req.body.items:[];
  const save=db.prepare(`
   INSERT INTO video_library
   (source_url,video_url,thumbnail_url,title,creator,license,license_url,source_page,mime_type,width,height,approval_status)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,'approved')
   ON CONFLICT(source_url) DO UPDATE SET
   video_url=excluded.video_url,
   thumbnail_url=excluded.thumbnail_url,
   title=excluded.title,
   creator=excluded.creator,
   license=excluded.license,
   license_url=excluded.license_url,
   mime_type=excluded.mime_type,
   width=excluded.width,
   height=excluded.height,
   updated_at=CURRENT_TIMESTAMP
  `);
  let saved=0;
  for(const v of incoming){
   const licence=String(v.license||'');
   const allowed=/public domain|cc0|cc by(?:-sa)?(?:\\s|$)/i.test(licence);
   const source=String(v.file_page||'');
   const video=String(v.video_url||'');
   if(!allowed||!/^https:\/\//i.test(source)||!/^https:\/\//i.test(video))continue;
   save.run(source,video,String(v.thumbnail_url||''),String(v.title||'Untitled').slice(0,500),
    String(v.creator||'Unknown').slice(0,500),licence.slice(0,100),
    String(v.license_url||''),source,String(v.mime_type||'video/unknown'),
    Number(v.width)||0,Number(v.height)||0);
   saved++;
  }
  res.json({ok:true,saved});
 }catch(e){
  console.error("Video library import:",e);
  res.status(500).json({error:"Could not save discovered videos."});
 }
});

app.get("/api/archive/discover", async (req, res) => {
  const term = String(req.query.q || "funny").trim().slice(0, 80);
  const phrase = term.replace(/["\\]/g, " ").trim() || "funny";
  const headers = {
    "User-Agent": "MentaPost/1.0 (video discovery)"
  };

  try {
    const searchUrl = new URL("https://archive.org/advancedsearch.php");
    searchUrl.search = new URLSearchParams({
      q: 'mediatype:movies AND "' + phrase + '"',
      "fl[]": "identifier",
      rows: "10",
      page: "1",
      output: "json"
    });

    const response = await fetch(searchUrl, {
      headers,
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw Error("Search failed");

    const searchData = await response.json();
    const records = searchData.response?.docs || [];

    const results = await Promise.allSettled(records.map(async record => {
      const identifier = record.identifier;
      if (!identifier) return null;

      const metadataResponse = await fetch(
        "https://archive.org/metadata/" + encodeURIComponent(identifier),
        { headers, signal: AbortSignal.timeout(15000) }
      );
      if (!metadataResponse.ok) return null;

      const data = await metadataResponse.json();
      const metadata = data.metadata || {};
      const files = (data.files || []).filter(file => {
        const name = String(file.name || "");
        return /\.(mp4|webm|mov|m4v|ogv|mpeg|mpg)$/i.test(name)
          && !name.includes("__ia_thumb");
      });

      if (!files.length) return null;

      const rights = String(metadata.rights || "");
      const license = String(metadata.licenseurl || "");
      const itemUrl = "https://archive.org/details/" + encodeURIComponent(identifier);

      return {
        identifier,
        title: String(metadata.title || record.title || identifier),
        creator: metadata.creator || record.creator || "Not specified",
        rights: rights || "Not specified",
        license_url: license || null,
        rights_review: "REQUIRED",
        source_url: itemUrl,
        videos: files.slice(0, 5).map(file => ({
          filename: file.name,
          format: file.format || null,
          size: file.size || null,
          video_url: "https://archive.org/download/" +
            encodeURIComponent(identifier) + "/" +
            file.name.split("/").map(encodeURIComponent).join("/")
        }))
      };
    }));

    const items = results
      .filter(result => result.status === "fulfilled" && result.value)
      .map(result => result.value);

    res.json({
      provider: "Internet Archive",
      account: "Logical-X",
      query: term,
      search_records: records.length,
      video_items: items.length,
      notice: "Review each item's rights and licence before publishing or reusing any video.",
      items
    });
  } catch (error) {
    res.status(502).json({
      error: "Internet Archive is temporarily unavailable. Please try again."
    });
  }
});

// Unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Upload and server errors
app.use((err, req, res, next) => {
  console.error('Request error:', err.message);
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: 'Upload failed: ' + err.message });
  }
  res.status(400).json({ error: err.message || 'Request failed.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log('MentaPost backend running on port ' + PORT);
  console.log('Health check: http://localhost:' + PORT + '/api/health');
});
