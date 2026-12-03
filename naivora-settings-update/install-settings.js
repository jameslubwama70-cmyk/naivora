'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = 'C:\\Users\\dell\\Downloads\\NAIVORA-MentaPost (6)\\NAIVORA\\naivora-backend';
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
const files = [
  { source: path.join(__dirname, 'naivora-server.js'), destination: path.join(projectRoot, 'server.js') },
  { source: path.join(__dirname, 'naivora-index.html'), destination: path.join(projectRoot, 'public', 'index.html') },
  { source: path.join(__dirname, 'naivora-image-creator.html'), destination: path.join(projectRoot, 'public', 'image-creator.html') },
  { source: path.join(__dirname, 'naivora-future-builder.html'), destination: path.join(projectRoot, 'public', 'future-builder.html') },
  { source: path.join(__dirname, 'naivora-teams.html'), destination: path.join(projectRoot, 'public', 'teams.html') },
  { source: path.join(__dirname, 'naivora-innovation-hub.html'), destination: path.join(projectRoot, 'public', 'innovation-hub.html') },
  { source: path.join(__dirname, 'naivora-admin.html'), destination: path.join(projectRoot, 'public', 'admin.html'), allowCreate: true },
  { source: path.join(__dirname, 'naivora-grant-admin.js'), destination: path.join(projectRoot, 'grant-naivora-admin.js'), allowCreate: true },
];

for (const file of files) {
  if (!fs.existsSync(file.source) || !fs.statSync(file.source).isFile()) {
    throw new Error(`Prepared file is missing: ${file.source}`);
  }
  const parent = path.dirname(file.destination);
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
    throw new Error(`Project folder was not found; no project files were changed: ${parent}`);
  }
  if (fs.existsSync(file.destination) && !fs.statSync(file.destination).isFile()) {
    throw new Error(`Project destination is not a file; no project files were changed: ${file.destination}`);
  }
  if (!fs.existsSync(file.destination) && !file.allowCreate) {
    throw new Error(`Project file was not found; no project files were changed: ${file.destination}`);
  }
}

const prepared = [];
for (const file of files) {
  const existed = fs.existsSync(file.destination);
  const backup = existed ? `${file.destination}.before-admin-security-${stamp}.bak` : null;
  if (backup) fs.copyFileSync(file.destination, backup, fs.constants.COPYFILE_EXCL);
  prepared.push({ ...file, existed, backup });
}

try {
  for (const file of prepared) fs.copyFileSync(file.source, file.destination);
} catch (error) {
  for (const file of prepared) {
    if (file.existed && file.backup) fs.copyFileSync(file.backup, file.destination);
    else if (fs.existsSync(file.destination)) fs.unlinkSync(file.destination);
  }
  throw error;
}

for (const file of prepared) {
  console.log(`Updated: ${file.destination}`);
  if (file.backup) console.log(`Backup:  ${file.backup}`);
  else console.log('Created: (new file; no prior version to back up)');
}
