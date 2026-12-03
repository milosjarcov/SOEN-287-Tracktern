// Tracktern server


// ---------- 1. Setup ----------

// Read the secret from the .env file (quiet: true stops dotenv from printing a message).
require('dotenv').config({ quiet: true });

const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// The session secret must come from the .env file, never from the code.
if (!process.env.SESSION_SECRET) {
  console.log('SESSION_SECRET is missing. Copy .env.example to .env and set it.');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

// Read the JSON that the pages send. It ends up in req.body.
app.use(express.json());

// Sessions remember who is logged in: after login we put the user's id in req.session.userId.
// The browser only gets a cookie with a random session id.
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,              // only save the session when it changed
  saveUninitialized: false,   // no cookie until someone logs in
  cookie: {
    httpOnly: true,              // JavaScript on the page cannot read the cookie
    sameSite: 'lax',             // the cookie is not sent with requests from other websites
    maxAge: 8 * 60 * 60 * 1000   // log out after 8 hours
  }
}));

// Anyone can open the files in the public folder: home page, log in, sign up, CSS, JavaScript.
app.use(express.static(path.join(__dirname, 'public')));


// ---------- 2. Helper functions ----------

const dataFolder = path.join(__dirname, 'data');

// Create the data folder the first time the server starts.
if (!fs.existsSync(dataFolder)) {
  fs.mkdirSync(dataFolder);
}

// Read a list from a JSON file in the data folder (an empty list if the file does not exist yet).
function readData(fileName) {
  const filePath = path.join(dataFolder, fileName);
  if (!fs.existsSync(filePath)) {
    return [];
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// Save a list to a JSON file in the data folder.
function saveData(fileName, list) {
  fs.writeFileSync(path.join(dataFolder, fileName), JSON.stringify(list, null, 2));
}

// Turn a value sent by the page into clean text.
// Anything that is not text (a number, a list, nothing at all) becomes '', so it cannot crash the server.
function cleanText(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim();
}

// Take only the 6 fields of an application from the request.
// Nothing else is kept, so nobody can send their own id or userId.
function readApplication(body) {
  return {
    company: cleanText(body.company),
    role: cleanText(body.role),
    link: cleanText(body.link),
    deadline: cleanText(body.deadline),
    stage: cleanText(body.stage),
    notes: cleanText(body.notes)
  };
}

// Check an application. Gives back an error message, or '' when everything is fine.
function checkApplication(application) {
  if (application.company === '' || application.role === '') {
    return 'Company and role are required.';
  }
  // Only http and https links, so a "javascript:" link can never run code when someone clicks it.
  if (application.link !== '' && !application.link.startsWith('http://') && !application.link.startsWith('https://')) {
    return 'The link must start with http:// or https://';
  }
  // The deadline must be a real day: turn it into a date and back into text (the first 10
  // characters of toISOString). A day like 2026-02-30 comes back different or as "Invalid Date".
  if (application.deadline !== '') {
    const date = new Date(application.deadline);
    if (isNaN(date) || date.toISOString().slice(0, 10) !== application.deadline) {
      return 'The deadline must be a real date like 2026-11-28.';
    }
  }
  if (!['saved', 'applied', 'oa', 'interview', 'offer', 'rejected'].includes(application.stage)) {
    return 'The stage is not valid.';
  }
  return '';
}

// Middleware for the API: stop here if nobody is logged in.
function checkLogin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please log in first.' });
  }
  next();
}

// Find the position of the application with the id in the address that ALSO belongs to the
// logged-in user. Gives -1 if there is none, so someone else's application is "not found".
function findMine(applications, req) {
  return applications.findIndex(function (item) {
    return item.id === req.params.id && item.userId === req.session.userId;
  });
}


// ---------- 3. The board page ----------

// board.html is in the private folder, not in public, so the server can check the login first.
app.get('/board.html', function (req, res) {
  if (!req.session.userId) {
    return res.redirect('/login.html');
  }
  res.sendFile(path.join(__dirname, 'private', 'board.html'));
});


// ---------- 4. Sign up, log in, log out ----------

app.post('/api/signup', function (req, res) {
  const name = cleanText(req.body.name);
  const email = cleanText(req.body.email).toLowerCase();
  const password = cleanText(req.body.password);

  // Check everything here, even though the browser checks the form too.
  if (name === '' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
    return res.status(400).json({ error: 'Enter your name, a valid email and a password of at least 8 characters.' });
  }

  const users = readData('users.json');
  const existingUser = users.find(function (item) {
    return item.email === email;
  });
  if (existingUser) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const user = {
    id: crypto.randomUUID(),
    name: name,
    email: email,
    // Never save the real password. bcrypt turns it into a hash that cannot be turned back.
    passwordHash: bcrypt.hashSync(password, 10)
  };
  users.push(user);
  saveData('users.json', users);

  req.session.userId = user.id; // log the new user in right away
  res.json({ ok: true });
});

app.post('/api/login', function (req, res) {
  const email = cleanText(req.body.email).toLowerCase();
  const password = cleanText(req.body.password);
  const user = readData('users.json').find(function (item) {
    return item.email === email;
  });

  // compareSync hashes the typed password the same way and compares it with the saved hash.
  // Same message for a wrong email and a wrong password, so nobody can find out who has an account.
  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Wrong email or password.' });
  }

  req.session.userId = user.id;
  res.json({ ok: true });
});

app.post('/api/logout', function (req, res) {
  // Delete the session, so the cookie no longer logs anyone in.
  req.session.destroy(function () {
    res.json({ ok: true });
  });
});


// ---------- 5. Applications ----------
// Every route here uses checkLogin and only touches the logged-in user's applications.

// List the logged-in user's applications.
app.get('/api/applications', checkLogin, function (req, res) {
  const mine = readData('applications.json').filter(function (item) {
    return item.userId === req.session.userId;
  });
  res.json(mine);
});

// Add an application.
app.post('/api/applications', checkLogin, function (req, res) {
  const application = readApplication(req.body);
  const error = checkApplication(application);
  if (error !== '') {
    return res.status(400).json({ error: error });
  }
  application.id = crypto.randomUUID();
  application.userId = req.session.userId; // the owner comes from the session, never from the page

  const applications = readData('applications.json');
  applications.push(application);
  saveData('applications.json', applications);
  res.json(application);
});

// Edit an application. The edit form and drag and drop both use this.
app.put('/api/applications/:id', checkLogin, function (req, res) {
  const applications = readData('applications.json');
  const index = findMine(applications, req);
  if (index === -1) {
    return res.status(404).json({ error: 'Application not found.' });
  }

  const application = readApplication(req.body);
  const error = checkApplication(application);
  if (error !== '') {
    return res.status(400).json({ error: error });
  }
  application.id = req.params.id;
  application.userId = req.session.userId;

  applications[index] = application; // replace the old version
  saveData('applications.json', applications);
  res.json(application);
});

// Delete an application.
app.delete('/api/applications/:id', checkLogin, function (req, res) {
  const applications = readData('applications.json');
  const index = findMine(applications, req);
  if (index === -1) {
    return res.status(404).json({ error: 'Application not found.' });
  }

  applications.splice(index, 1); // remove 1 item at that position
  saveData('applications.json', applications);
  res.json({ ok: true });
});


// ---------- 6. Errors ----------

// Anything that goes wrong (for example broken JSON) ends up here instead of crashing the server.
// The user gets a short message, the details only go to the server console.
// Express knows this is the error handler because the function has 4 parameters.
app.use(function (err, req, res, next) {
  console.log('Error:', err.message);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

app.listen(PORT, function () {
  console.log('Tracktern is running at http://localhost:' + PORT);
});
