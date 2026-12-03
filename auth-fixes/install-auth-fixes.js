'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = 'C:\\Users\\dell\\Downloads\\NAIVORA-MentaPost (6)\\NAIVORA\\naivora-backend';
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const files = [
  {
    source: path.join(__dirname, 'naivora-server.js'),
    destination: path.join(projectRoot, 'server.js'),
  },
  {
    source: path.join(__dirname, 'naivora-index.html'),
    destination: path.join(projectRoot, 'public', 'index.html'),
  },
  {
    source: path.join(__dirname, 'mentapost-server.js'),
    destination: path.join(projectRoot, 'mentapost-backend', 'mentapost-backend', 'server.js'),
  },
  {
    source: path.join(__dirname, 'mentapost-index.html'),
    destination: path.join(projectRoot, 'mentapost-backend', 'mentapost-backend', 'public', 'index.html'),
  },
];

for (const file of files) {
  if (!fs.existsSync(file.source) || !fs.statSync(file.source).isFile()) {
    throw new Error(`Prepared update file is missing: ${file.source}`);
  }
  if (!fs.existsSync(file.destination) || !fs.statSync(file.destination).isFile()) {
    throw new Error(`Project file was not found; no project files were changed: ${file.destination}`);
  }
}

const backups = files.map((file) => {
  const backup = `${file.destination}.before-auth-fixes-${stamp}.bak`;
  fs.copyFileSync(file.destination, backup, fs.constants.COPYFILE_EXCL);
  return { ...file, backup };
});

try {
  for (const file of backups) fs.copyFileSync(file.source, file.destination);
} catch (error) {
  for (const file of backups) fs.copyFileSync(file.backup, file.destination);
  throw error;
}

for (const file of backups) {
  console.log(`Updated: ${file.destination}`);
  console.log(`Backup:  ${file.backup}`);
}
